from datetime import datetime, timedelta
import time
import xml.etree.ElementTree as ET
from flask import Blueprint, Response, jsonify, request, send_from_directory
from flask_jwt_extended import create_access_token, jwt_required, get_jwt_identity, decode_token
from jwt.exceptions import InvalidTokenError, PyJWTError
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename
import os
import uuid
from bson import ObjectId
from bson.errors import InvalidId
from flask import current_app
import requests
import json

from .services.db import players_collection, games_collection, matches_collection, wishlists_collection, rulebooks_collection, achievements_collection
from .services.bgg_import import import_games_from_bgg, parse_bgg_item
from .services.achievements_management import check_update_achievements
from .services.achievements_setup import create_achievements

from .services.s3 import S3Client

logger = current_app.logger

def _env_flag(name, default='False'):
    return os.getenv(name, default).strip().lower() in ['true', '1', 't', 'yes']

RAG_ENABLED = _env_flag('ENABLE_RAG')
REGISTRATION_DISABLED = _env_flag('DISABLE_REGISTRATION')
STORAGE_TYPE = os.getenv('STORAGE_TYPE', 'local')
BGG_API_KEY = os.getenv('BGG_API_KEY')
JWT_STORAGE = os.getenv('JWT_STORAGE', 'cookie')
JWT_COOKIE_NAME = current_app.config.get('JWT_ACCESS_COOKIE_NAME', 'jwt_token')
JWT_COOKIE_SECURE = current_app.config.get('JWT_COOKIE_SECURE', True)
ALLOWED_IMAGE_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'}
MIN_PASSWORD_LENGTH = 6

# RAG dependencies (llama-index, pinecone, ...) are heavy: load them only when the feature is enabled.
rag = None
index = None
embedding_provider = None
if RAG_ENABLED:
    from .services import rag
    index, embedding_provider = rag.initialize_pinecone()

if STORAGE_TYPE in ['s3']:
    S3Client.get_client()
elif STORAGE_TYPE in ['local']:
    # Create the upload folder if it doesn't exist
    os.makedirs(current_app.config['UPLOAD_FOLDER'], exist_ok=True)


def _allowed_image(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_IMAGE_EXTENSIONS

def _unique_filename(filename):
    safe_name = secure_filename(filename) or 'file'
    return f"{uuid.uuid4()}_{safe_name}"

def _set_auth_cookie(response, access_token):
    response.set_cookie(
        JWT_COOKIE_NAME,
        access_token,
        httponly=True,
        secure=JWT_COOKIE_SECURE,
        max_age=current_app.config['JWT_ACCESS_TOKEN_EXPIRES'],
        samesite='None' if JWT_COOKIE_SECURE else 'Lax',
        partitioned=JWT_COOKIE_SECURE,
    )

def _auth_response(message, access_token):
    if JWT_STORAGE == 'cookie':
        response = jsonify({'message': message})
        _set_auth_cookie(response, access_token)
        return response
    return jsonify({'message': message, 'jwt_token': access_token})

def _new_player_document(username, password_hash=None, email=None, is_guest=False):
    return {
        'username': username,
        'password': password_hash,
        'email': email,
        'is_guest': is_guest,
        'image': "",
        'created_at': datetime.now(),
        'achievements': [],
        'matches': [],
        'wins': 0,
        'winstreak': 0,
        'longest_winstreak': 0,
        'losses': 0,
        'total_matches': 0,
        'num_competitive_win': 0,
    }

def _parse_date(value, field_name):
    if not value:
        return None, None
    try:
        return datetime.strptime(value, '%Y-%m-%d'), None
    except ValueError:
        return None, (jsonify({'error': f'Invalid {field_name} format. Use YYYY-MM-DD'}), 400)

def _date_range_from_args():
    start_date, err = _parse_date(request.args.get('start_date'), 'start_date')
    if err:
        return None, None, err
    end_date, err = _parse_date(request.args.get('end_date'), 'end_date')
    if err:
        return None, None, err
    return start_date, end_date, None

def _get_player_or_404(player_name):
    player = players_collection.find_one({'username': player_name})
    if not player:
        return None, (jsonify({'error': f'Player {player_name} not found'}), 404)
    return player, None

def _player_or_current():
    player_name = request.args.get('username') or get_jwt_identity()
    player, err = _get_player_or_404(player_name)
    return player_name, player, err

def _record_score(game):
    # Older imports stored record_score_by_player as "" for expansions
    record = game.get('record_score_by_player')
    if not isinstance(record, dict):
        return {'id': '', 'name': '', 'score': 0}
    return record

def _bgg_get(url, params=None):
    headers = {}
    if BGG_API_KEY:
        headers["Authorization"] = f"Bearer {BGG_API_KEY}"
    resp = requests.get(url, headers=headers, params=params, timeout=15)
    retries = 0
    # BGG answers 202 while it prepares the response: poll a few times before giving up
    while resp.status_code == 202 and retries < 5:
        retries += 1
        time.sleep(2)
        resp = requests.get(url, headers=headers, params=params, timeout=15)
    return resp

def _fetch_bgg_item(game_id):
    """Fetch a single BGG thing and return (xml_item, error_response)."""
    try:
        resp = _bgg_get('https://boardgamegeek.com/xmlapi2/thing', params={'id': game_id})
    except requests.RequestException as e:
        logger.error("BGG request failed: %s", e)
        return None, (jsonify({'error': 'BoardGameGeek is not reachable right now, try again later'}), 502)
    if resp.status_code != 200:
        logger.error("BGG thing %s returned %s: %s", game_id, resp.status_code, resp.text[:200])
        return None, (jsonify({'error': f'Failed to fetch game information from BGG (status {resp.status_code})'}), 502)
    try:
        item = ET.fromstring(resp.content).find('item')
    except ET.ParseError:
        return None, (jsonify({'error': 'Invalid response from BGG'}), 502)
    if item is None:
        return None, (jsonify({'error': 'Game not found on BGG'}), 404)
    return item, None


bgg_bp = Blueprint('bgg', __name__)

@bgg_bp.route('/bgg/search', methods=['GET'])
@jwt_required()
def bgg_search():
    query = request.args.get('query', '').strip()
    if not query:
        return jsonify({'error': 'Missing query'}), 400
    try:
        resp = _bgg_get('https://boardgamegeek.com/xmlapi2/search', params={'query': query, 'type': 'boardgame,boardgameexpansion'})
    except requests.RequestException:
        return jsonify({'error': 'BoardGameGeek is not reachable'}), 502
    return Response(resp.content, status=resp.status_code, content_type=resp.headers.get("Content-Type"))

@bgg_bp.route('/bgg/thing', methods=['GET'])
@jwt_required()
def bgg_thing():
    object_id = request.args.get('id', '').strip()
    if not object_id:
        return jsonify({'error': 'Missing id'}), 400
    try:
        resp = _bgg_get('https://boardgamegeek.com/xmlapi2/thing', params={'id': object_id})
    except requests.RequestException:
        return jsonify({'error': 'BoardGameGeek is not reachable'}), 502
    return Response(resp.content, status=resp.status_code, content_type=resp.headers.get("Content-Type"))

auth_bp = Blueprint('auth', __name__)

@auth_bp.route('/config', methods=['GET'])
def get_config():
    # Public, non-sensitive runtime configuration used by the frontend
    return jsonify({
        'registration_enabled': not REGISTRATION_DISABLED,
        'rag_enabled': RAG_ENABLED,
        'jwt_storage': JWT_STORAGE,
    }), 200

@auth_bp.route('/check-auth', methods=['GET'])
def check_auth():
    token = None
    if JWT_STORAGE == 'cookie':
        token = request.cookies.get(JWT_COOKIE_NAME)
    else:
        token = request.headers.get('Authorization')
        if token and token.startswith('Bearer '):
            token = token.split(' ', 1)[1]
    if not token:
        return jsonify({'authenticated': False}), 401
    try:
        decoded = decode_token(token)
        return jsonify({'authenticated': True, 'username': decoded.get('sub')}), 200
    except (InvalidTokenError, PyJWTError, Exception):
        return jsonify({'authenticated': False}), 401

@auth_bp.route('/register', methods=['POST'])
def register():
    if REGISTRATION_DISABLED:
        return jsonify({'error': 'Registration is disabled on this instance'}), 403

    data = request.get_json(silent=True) or {}
    username = (data.get('username') or '').strip()
    password = data.get('password') or ''
    email = (data.get('mail') or data.get('email') or '').strip() or None

    if not username or not password:
        return jsonify({'error': 'Missing username or password'}), 400
    if len(password) < MIN_PASSWORD_LENGTH:
        return jsonify({'error': f'Password must be at least {MIN_PASSWORD_LENGTH} characters long'}), 400
    if email and ('@' not in email or '.' not in email.split('@')[-1]):
        return jsonify({'error': 'Invalid email address'}), 400

    user = players_collection.find_one({'username': username})
    if user and not user.get('is_guest'):
        return jsonify({'error': 'Username already exists'}), 409

    if user:
        # A guest player with this name exists: the new account claims it, keeping its match history
        players_collection.update_one(
            {'_id': user['_id']},
            {'$set': {
                'password': generate_password_hash(password),
                'email': email,
                'is_guest': False,
                'claimed_at': datetime.now(),
            }}
        )
    else:
        players_collection.insert_one(_new_player_document(username, generate_password_hash(password), email))

    access_token = create_access_token(identity=username)
    return _auth_response('Register successful', access_token), 201

@auth_bp.route('/login', methods=['POST'])
def login():
    data = request.get_json(silent=True) or {}
    username = (data.get('username') or '').strip()
    password = data.get('password') or ''

    if not username or not password:
        return jsonify({'error': 'Missing username or password'}), 400

    user = players_collection.find_one({'username': username})
    # Guest players have no password and cannot log in
    if not user or not user.get('password') or not check_password_hash(user['password'], password):
        return jsonify({'error': 'Invalid username or password'}), 401

    access_token = create_access_token(identity=username)
    return _auth_response('Login successful', access_token), 200

@auth_bp.route('/logout', methods=['GET', 'POST'])
@jwt_required(optional=True)
def logout():
    # Works even with an expired token so the client can always clear its session
    response = jsonify({'message': 'Logout successful'})
    response.set_cookie(JWT_COOKIE_NAME, '', expires=0, httponly=True,
                        secure=JWT_COOKIE_SECURE, samesite='None' if JWT_COOKIE_SECURE else 'Lax')
    return response, 200

data_bp = Blueprint('games', __name__)


@data_bp.route('/games', methods=['GET'])
@jwt_required()
def get_games():
    try:
        # The embedded match history can grow large and is never used by the collection views
        games = games_collection.find({}, {'matches': 0})
        
        games_data = []

        for game in games:
            game['_id'] = str(game['_id'])
            games_data.append(game)

        return jsonify(games_data), 200
    except Exception as e:
        logger.exception("Failed to fetch games")
        return jsonify({'error': 'Failed to fetch games'}), 500
    
@data_bp.route('/updateGames', methods=['POST'])
@jwt_required()
def update_games():
    data = request.get_json(silent=True) or {}
    game_id = data.get('game_id')
    isGifted = bool(data.get('isGifted'))
    game_price = data.get('price')
    location = data.get('location')

    if not game_id:
        return jsonify({'error': 'Input not valid'}), 400

    try:
        price = float(game_price) if game_price not in (None, '') else None
    except (TypeError, ValueError):
        return jsonify({'error': 'Price must be a number'}), 400
    if price is not None and price < 0:
        return jsonify({'error': 'Price must be positive'}), 400

    res = games_collection.update_one({'bgg_id': game_id}, {'$set': {'isGifted': isGifted, 'price': price, 'location': location}})
    if res.matched_count == 0:
        return jsonify({'error': 'Game not found'}), 404
    return jsonify({'message': 'Game updated successfully'}), 200



PLAYER_PUBLIC_FIELDS = {
    '_id': 1, 'username': 1, 'image': 1, 'is_guest': 1, 'wins': 1, 'losses': 1,
    'total_matches': 1, 'winstreak': 1, 'longest_winstreak': 1,
}

@data_bp.route('/players', methods=['GET'])
@jwt_required()
def get_players():
    try:
        players_data = []
        for player in players_collection.find({}, PLAYER_PUBLIC_FIELDS).sort('username', 1):
            player['_id'] = str(player['_id'])
            player['is_guest'] = bool(player.get('is_guest', False))
            players_data.append(player)

        return jsonify(players_data), 200
    except Exception as e:
        logger.exception("Failed to fetch players")
        return jsonify({'error': 'Failed to fetch players'}), 500

@data_bp.route('/players', methods=['POST'])
@jwt_required()
def create_guest_player():
    # Guest players can take part in matches without having an account
    data = request.get_json(silent=True) or {}
    username = (data.get('username') or '').strip()

    if not username:
        return jsonify({'error': 'Missing username'}), 400
    if len(username) > 50:
        return jsonify({'error': 'Username too long'}), 400
    if players_collection.find_one({'username': username}):
        return jsonify({'error': 'A player with this name already exists'}), 409

    player = _new_player_document(username, is_guest=True)
    result = players_collection.insert_one(player)

    return jsonify({
        '_id': str(result.inserted_id),
        'username': username,
        'is_guest': True,
        'image': "",
        'wins': 0,
        'losses': 0,
        'total_matches': 0,
        'winstreak': 0,
        'longest_winstreak': 0,
    }), 201

def _parse_match_players():
    players = []
    index = 0
    seen_ids = set()
    while True:
        player_id = request.form.get(f'players[{index}][id]')
        if player_id is None:
            break
        raw_score = (request.form.get(f'players[{index}][score]') or '').strip()
        player_name = request.form.get(f'players[{index}][name]')
        player_team = (request.form.get(f'players[{index}][team]') or '').strip() or None
        try:
            player_score = int(float(raw_score)) if raw_score else 0
        except ValueError:
            return None, f'Invalid score for player {player_name or player_id}'
        try:
            ObjectId(player_id)
        except (InvalidId, TypeError):
            return None, f'Invalid player id {player_id}'
        if player_id in seen_ids:
            return None, 'The same player is listed twice'
        seen_ids.add(player_id)
        players.append({'id': player_id, 'name': player_name, 'score': player_score, 'team': player_team})
        index += 1
    return players, None

@data_bp.route('/logmatch', methods=['POST'])
@jwt_required()
def log_match():
    date = (request.form.get('date') or '').strip()
    duration = (request.form.get('duration') or '').strip()
    game_name = request.form.get('game')
    game_id = request.form.get('game_id')
    note = request.form.get('note')
    isWin = request.form.get('isWin', '').strip().lower() in ['true', '1', 'yes']
    isTeamMatch = request.form.get('isTeamMatch', '').strip().lower() in ['true', '1', 'yes']
    winning_team = (request.form.get('winningTeam') or '').strip() or None
    use_manual_winner = request.form.get('useManualWinner', '').strip().lower() in ['true', '1', 'yes']
    manual_winner_id = (request.form.get('manualWinner') or '').strip() or None

    # --- Validation (before touching storage or the database) ---
    if not game_id:
        return jsonify({'error': 'Missing game'}), 400
    _, date_err = _parse_date(date, 'date')
    if not date or date_err:
        return jsonify({'error': 'Invalid date. Use YYYY-MM-DD'}), 400
    try:
        duration_int = int(float(duration))
    except (TypeError, ValueError):
        return jsonify({'error': 'Duration must be a number of minutes'}), 400
    if duration_int < 0:
        return jsonify({'error': 'Duration must be positive'}), 400
    duration = str(duration_int)

    players, players_err = _parse_match_players()
    if players_err:
        return jsonify({'error': players_err}), 400
    if not players:
        return jsonify({'error': 'At least one player is required'}), 400

    game = games_collection.find_one({'bgg_id': game_id})
    if not game:
        return jsonify({'error': 'Game not found'}), 404
    if game.get('type') == 'expansion':
        return jsonify({'error': 'Matches must be logged on the base game, not on an expansion'}), 400

    known_ids = {str(p['_id']) for p in players_collection.find({'_id': {'$in': [ObjectId(p['id']) for p in players]}}, {'_id': 1})}
    missing = [p['name'] or p['id'] for p in players if p['id'] not in known_ids]
    if missing:
        return jsonify({'error': f"Unknown players: {', '.join(missing)}"}), 400

    is_cooperative = bool(game.get('is_cooperative'))
    if is_cooperative:
        isTeamMatch = False
        use_manual_winner = False
        winning_team = None
        manual_winner_id = None
    elif isTeamMatch:
        use_manual_winner = False
        manual_winner_id = None
        if any(p['team'] is None for p in players):
            return jsonify({'error': 'Every player must be assigned to a team'}), 400
        if not winning_team:
            return jsonify({'error': 'Select the winning team'}), 400
        if winning_team not in {p['team'] for p in players}:
            return jsonify({'error': 'The winning team has no players'}), 400
    elif use_manual_winner:
        winning_team = None
        if not manual_winner_id or manual_winner_id not in {p['id'] for p in players}:
            return jsonify({'error': 'Select a valid winner'}), 400
    else:
        winning_team = None
        manual_winner_id = None

    # Handle file upload
    image_file_name = None

    if 'image' in request.files:
        file = request.files['image']

        if file.filename == '':
            return jsonify({'error': 'No selected file'}), 400
        if not _allowed_image(file.filename):
            return jsonify({'error': 'Only image files are allowed'}), 400
        unique_file = _unique_filename(file.filename)
        if STORAGE_TYPE in ['local']:
            image_file_name = os.path.join(current_app.config['UPLOAD_FOLDER'], unique_file)
            file.save(image_file_name)
        elif STORAGE_TYPE in ['s3']:
             image_file_name = S3Client.put(
                file,
                unique_file,
                content_type=file.content_type
            )

    # Compute winner, worst_score_player, total_score
    if is_cooperative:
        # Cooperative match: everybody wins or everybody loses
        winner = list(players) if isWin else []
        total_score = None
        worst_score_player = None
    elif isTeamMatch:
        winner = [player for player in players if player['team'] == winning_team]
        total_score = None
        worst_score_player = None
    elif use_manual_winner:
        winner = next(player for player in players if player['id'] == manual_winner_id)
        total_score = None
        worst_score_player = None
    else:
        winner = max(players, key=lambda x: x['score'])
        total_score = sum(player['score'] for player in players)
        worst_score_player = min(players, key=lambda x: x['score'])

    def player_is_winner(player):
        if is_cooperative:
            return isWin
        if isTeamMatch:
            return player['team'] == winning_team
        return isinstance(winner, dict) and player['id'] == winner['id']

    match_data = {
        'game_id': game_id,
        'game_name': game_name or game.get('name'),
        'game_image': (game.get('image') or {}).get('url'),
        'date': date,
        'players': list(players),
        'expansions_used': [],
        'notes': note,
        'game_duration': duration,
        'winner': winner,
        'worst_score_player': worst_score_player,
        'is_cooperative': is_cooperative,
        'is_team_match': isTeamMatch,
        'total_score': total_score,
        'winning_team': winning_team,
        'use_manual_winner': use_manual_winner,
        'logged_by': get_jwt_identity(),
    }

    if image_file_name is not None:
        match_data['image'] = {
            'type' : STORAGE_TYPE,
            'filename' : image_file_name
        }

    result = matches_collection.insert_one(match_data)
    match_id = result.inserted_id 

    # Update players' stats
    scores_count = not is_cooperative and not isTeamMatch and not use_manual_winner
    record = dict(_record_score(game))

    for player in players:
        player_data = players_collection.find_one({'_id': ObjectId(player['id'])})
        is_winner = player_is_winner(player)
        player_data['total_matches'] = player_data.get('total_matches', 0) + 1
        if is_winner:
            player_data['wins'] = player_data.get('wins', 0) + 1
            player_data['winstreak'] = player_data.get('winstreak', 0) + 1
            if scores_count:
                player_data['num_competitive_win'] = player_data.get('num_competitive_win', 0) + 1
        else:
            player_data['losses'] = player_data.get('losses', 0) + 1
            player_data['winstreak'] = 0
        
        if player_data['winstreak'] > player_data.get('longest_winstreak', 0):
            player_data['longest_winstreak'] = player_data['winstreak']

        player_data.setdefault('matches', []).append({
            'match_id': str(match_id),
            'game_id': game_id,
            'is_winner': is_winner,
            'score': player['score'],
            'date': date,
        })

        # Only competitive score-based matches can set a score record
        if scores_count and player['score'] > record.get('score', 0):
            record = {
                'id': player['id'],
                'name': player['name'],
                'score': player['score'],
            }

        players_collection.update_one({'_id': ObjectId(player['id'])}, {'$set': player_data})

    # Update game match history
    game_matches = game.get('matches') or []
    game_matches.append({
        'match_id': str(match_id),
        'game_duration': duration,
        'total_score': total_score,
        'winner': winner,
    })

    # Average score only over matches that actually have a score
    scored = [m['total_score'] for m in game_matches if m.get('total_score') is not None]
    average_score = sum(scored) / len(scored) if scored else 0

    games_collection.update_one({'bgg_id': game_id}, {'$set': {
        'matches': game_matches,
        'average_score': average_score,
        'record_score_by_player': record,
    }})

    # Achievements must never make a successfully saved match look like a failure
    warnings = []
    try:
        check_update_achievements([player['id'] for player in players], match_data)
    except Exception:
        logger.exception("Achievement update failed for match %s", match_id)
        warnings.append('Match saved, but achievements could not be updated')

    return jsonify({'message': 'Match logged successfully', 'match_id': str(match_id), 'warnings': warnings}), 201

@data_bp.route('/wishlist', methods=['GET'])
@jwt_required()
def get_wishlist():
    try:
        wishlists_data = []
        for wishlist in wishlists_collection.find():
            wishlist['_id'] = str(wishlist['_id'])
            wishlists_data.append(wishlist)

        return jsonify(wishlists_data), 200
    except Exception:
        logger.exception("Failed to fetch wishlist")
        return jsonify({'error': 'Failed to fetch wishlist'}), 500

@data_bp.route('/addwishlist', methods=['POST'])
@jwt_required()
def add_wishlist():
    data = request.get_json(silent=True) or {}
    game_id = str(data.get('game_id') or '').strip()
    notes = data.get('notes')

    if not game_id:
        return jsonify({'error': 'Missing game_id'}), 400

    if wishlists_collection.find_one({'game_id': game_id}):
        return jsonify({'error': 'Game already in the wishlist'}), 409
    
    username = get_jwt_identity()

    item, err = _fetch_bgg_item(game_id)
    if err:
        return err

    parsed = parse_bgg_item(item)
    game_data = {
        'username': username,
        'game_id': game_id,
        'game_name': parsed['name'],
        'min_players': parsed['min_players'],
        'max_players': parsed['max_players'],
        'average_duration': parsed['average_duration'],
        'image': parsed['image'],
        'is_cooperative': parsed['is_cooperative'],
        'notes': notes,
        'added_at': datetime.now(),
    }
    wishlists_collection.insert_one(game_data)

    return jsonify({'message': 'Game added to the wishlist'}), 201

@data_bp.route('/removewishlist', methods=['DELETE'])
@jwt_required()
def remove_wishlist():
    data = request.get_json(silent=True) or {}
    game_id = data.get('game_id')

    if not game_id:
        return jsonify({'error': 'Missing game_id'}), 400
    
    result = wishlists_collection.delete_one({'game_id': game_id})
    if result.deleted_count == 0:
        return jsonify({'error': 'Game not found in the wishlist'}), 404

    return jsonify({'message': 'Game removed from the wishlist'}), 200

@auth_bp.route('/uploads/<path:filename>')
def uploaded_file(filename):
    try:
        # Send the file from the upload folder
        return send_from_directory(current_app.config['UPLOAD_FOLDER'], filename)
    except Exception:
        return jsonify({'error': 'File not found'}), 404

@data_bp.route('/matchHistory', methods=['GET'])
@jwt_required()
def matchHistory():
    try:
        matches_data = []

        for match in matches_collection.find():
            match['_id'] = str(match['_id'])
            if 'image' in match.keys():
                if match['image']['type'] in ['s3']:
                    match['image_url'] = S3Client.get_url_from_filename(match['image']['filename'])
                elif match['image']['type'] in ['local']:
                    filename = os.path.basename(match['image']['filename'])
                    match['image_url'] = f"/uploads/{filename}"

                del match['image']
                    
            matches_data.append(match)

        # Sort matches by date in descending order
        matches_data.sort(key=lambda x: (x.get('date') or '', x['_id']), reverse=True)

        return jsonify(matches_data), 200
    except Exception:
        logger.exception("Failed to fetch match history")
        return jsonify({'error': 'Failed to fetch match history'}), 500


@data_bp.route('/achievements', methods=['GET'])
@jwt_required()
def get_achievements():
    # Achievements of the specified player, the logged user by default
    player_name = request.args.get('username') or get_jwt_identity()

    player, err = _get_player_or_404(player_name)
    if err:
        return err
    achievements = player.get('achievements', [])

    # Human readable names live in the achievements catalog
    names = {a['_id']: a.get('name') for a in achievements_collection.find({}, {'name': 1})}

    achievements_data = []

    for achievement in achievements:
        image = achievement.get('image') or {}
        if image.get('type') in ['s3']:
            image['filename'] = S3Client.get_url_from_filename(image['filename'])
        elif image.get('type') in ['local']:
            filename = os.path.basename(image['filename'])
            image['filename'] = f"/uploads/{filename}"
        achievement['image'] = image
        achievement['name'] = names.get(achievement.get('achievement_id'), achievement.get('achievement_id'))
            
        achievements_data.append(achievement)
   
    return jsonify(achievements_data), 200


@data_bp.route('/getGamesWithRules', methods=['GET'])
@jwt_required()
def getGamesWithRules():
    game_ids = rulebooks_collection.distinct('game_id')
    return jsonify(game_ids), 200


statistic_bp = Blueprint('statistic', __name__)

@data_bp.route('/addGame', methods=['POST'])
@jwt_required()
def addGame():
    data = request.get_json(silent=True) or {}
    game_id = str(data.get('game_id') or '').strip()

    if not game_id:
        return jsonify({'error': 'Missing game_id'}), 400

    if games_collection.find_one({'bgg_id': game_id}) is not None:
        return jsonify({'error': 'Game already in your collection'}), 409

    item, err = _fetch_bgg_item(game_id)
    if err:
        return err

    game_data = parse_bgg_item(item)
    games_collection.insert_one(game_data)
    return jsonify({'message': 'Game added successfully', 'name': game_data['name']}), 201

### GLOBAL STATS ###

@statistic_bp.route('/totHours', methods=['GET'])
@jwt_required()
def totHours():
    start_date, end_date, err = _date_range_from_args()
    if err:
        return err
    start_date = start_date or datetime(1970, 1, 1)
    end_date = end_date or datetime.now()

    try:
        # Find matches in the date range
        pipeline = [
            {
                '$addFields': {
                    'date_obj': {
                        '$dateFromString': {
                            'dateString': '$date',
                            'format': '%Y-%m-%d'
                        }
                    }
                }
            },
            {
                '$match': {
                    'date_obj': {
                        '$gte': start_date,
                        '$lte': end_date
                    }
                }
            },
            {
                '$group': {
                    '_id': None,
                    'total_hours': {
                        '$sum': {
                            '$toInt': '$game_duration'  # Convert string to integer before summing
                        }
                    }
                }
            },
            {
                '$project': {
                    '_id': 0,
                    'total_hours': {  # Divide total minutes by 60 to get hours
                        '$divide': ['$total_hours', 60]
                    }
                }
            }
        ]

        result = list(matches_collection.aggregate(pipeline))


        if result:
            total_hours = round(result[0]['total_hours'], 2)
        else:
            total_hours = 0


        return jsonify({
            "type": "number",
            "value": total_hours,
            "unit": "hours",
            "description": "Total hours played between " + start_date.strftime('%Y-%m-%d') + " and " + end_date.strftime('%Y-%m-%d')
        }), 200
    except Exception:
        logger.exception("totHours failed")
        return jsonify({'error': 'Failed to compute total hours'}), 500

@statistic_bp.route('/totMatches', methods=['GET'])
@jwt_required()
def totMatches():
        start_date, end_date, err = _date_range_from_args()
        if err:
            return err
        start_date = start_date or datetime(1970, 1, 1)
        end_date = end_date or datetime.now()
        
        try:
            # Find matches in the date range

            pipeline = [
                {
                    '$addFields': {
                        'date_obj': {
                            '$dateFromString': {
                                'dateString': '$date',
                                'format': '%Y-%m-%d'
                            }
                        }
                    }
                },
                {
                    '$match': {
                        'date_obj': {
                            '$gte': start_date,
                            '$lte': end_date
                        }
                    }
                }
            ]

            #result = list(matches_collection.aggregate(pipeline))
            
            total_matches = len(list(matches_collection.aggregate(pipeline)))
    
            
    
            return jsonify({
                "type": "number",
                "value": total_matches,
                "unit": "matches",
                "description": "Total matches played between " + start_date.strftime('%Y-%m-%d') + " and " + end_date.strftime('%Y-%m-%d')
            }), 200
        except Exception:
            logger.exception("totMatches failed")
            return jsonify({'error': 'Failed to compute total matches'}), 500
        
### PLAYER STATS ###

@statistic_bp.route('/playerWins', methods=['GET'])
@jwt_required()
def playerWins():
    start_date_str = request.args.get('start_date')
    end_date_str = request.args.get('end_date')
    start_date, end_date, err = _date_range_from_args()
    if err:
        return err

    player_name, player, err = _player_or_current()
    if err:
        return err

    if start_date_str is None and end_date_str is None:
        # Read from player's collection
        return jsonify({
            "type": "number",
            "value": player.get('wins', 0),
            "unit": "wins",
            "description": "Total wins of player " + player_name
        }), 200
    else:
        start_date = start_date or datetime(1970, 1, 1)
        end_date = end_date or datetime.now()

        # Find matches in the date range from the player's collection where the player is the winner
        pipeline = [
            {
                "$match": {
                    "username": player_name
                }
            },
            {
                "$project": {
                    "matches": {
                        "$filter": {
                            "input": "$matches",
                            "as": "match",
                            "cond": {
                                "$let": {
                                    "vars": {
                                        # Convert the string date to a date object
                                        "match_date_obj": {
                                            "$dateFromString": {
                                                "dateString": "$$match.date", # Use the correct field name ('date')
                                                "format": "%Y-%m-%d",
                                                "onError": None, # Return null if conversion fails
                                                "onNull": None   # Return null if date string is null
                                            }
                                        }
                                    },
                                    "in": {
                                        "$and": [
                                            {"$ne": ["$$match_date_obj", None]}, # Ensure conversion was successful
                                            {"$eq": ["$$match.is_winner", True]},
                                            {"$gte": ["$$match_date_obj", start_date]}, # Compare date objects
                                            {"$lte": ["$$match_date_obj", end_date]}   # Compare date objects
                                        ]
                                    }
                                }
                            }
                        }
                    }
                }
            },
            {
                "$unwind": "$matches"
            },
            {
                "$count": "total_wins"
            }
        ]

        result = list(players_collection.aggregate(pipeline))

        if result:
            total_wins = result[0]["total_wins"]
        else:
            total_wins = 0

        return jsonify({
            "type": "number",
            "value": total_wins,
            "unit": "wins",
            "description": "Total wins of player " + player_name + " between " + start_date.strftime('%Y-%m-%d') + " and " + end_date.strftime('%Y-%m-%d')
        }), 200
                

@statistic_bp.route('/playerWinRate', methods=['GET'])
@jwt_required()
def playerWinRate():
    start_date_str = request.args.get('start_date')
    end_date_str = request.args.get('end_date')
    start_date, end_date, err = _date_range_from_args()
    if err:
        return err

    player_name, player, err = _player_or_current()
    if err:
        return err

    if start_date_str is None and end_date_str is None:
        # Read from player's collection, prevent division by zero
        if player.get('total_matches', 0) > 0:
            winrate = (player.get('wins', 0) / player['total_matches']) * 100
        else:
            winrate = 0
        
        return jsonify({
            "type": "percentage",
            "value": winrate,
            "unit": "%",
            "description": "Winrate of player " + player_name
        }), 200
    else:
        start_date = start_date or datetime(1970, 1, 1)
        end_date = end_date or datetime.now()

        # Calculate the win rate over a period of time from the player's collection

        # Find matches in the date range from the player's collection

        pipeline = [
            # 1. Filter the player by username
            {
                "$match": {
                    "username": player_name
                }
            },
            # 2. Filter matches by date range
            {
                "$project": {
                    "matches": {
                        "$filter": {
                            "input": "$matches",
                            "as": "match",
                            "cond": {
                                "$let": {  # Use $let to define a temporary variable
                                    "vars": {
                                        "match_date_obj": {
                                            "$dateFromString": {
                                                "dateString": "$$match.date", # Convert the date string
                                                "format": "%Y-%m-%d",
                                                "onError": None,
                                                "onNull": None
                                            }
                                        }
                                    },
                                    "in": {
                                        "$and": [
                                            {"$ne": ["$$match_date_obj", None]}, # Ensure conversion was successful
                                            {"$gte": ["$$match_date_obj", start_date]}, # Compare date objects
                                            {"$lte": ["$$match_date_obj", end_date]}   # Compare date objects
                                        ]
                                    }
                                }
                            }
                        }
                    }
                }
            },
            # 3. Unwind the matches array
            {
                "$unwind": "$matches"
            },
            # 4. Group by the player (or any field, since we're calculating a total)
            {
                "$group": {
                    "_id": None,  # We don't need a specific group key
                    "total_matches": {"$sum": 1},
                    "total_wins": {"$sum": {"$cond": [{"$eq": ["$matches.is_winner", True]}, 1, 0]}}
                }
            },
            # 5. Calculate the winrate
            {
                "$project": {
                    "total_matches": 1,
                    "total_wins": 1,
                    "winrate": {
                        "$cond": [
                            {"$gt": ["$total_matches", 0]},
                            {"$multiply": [{"$divide": ["$total_wins", "$total_matches"]}, 100]},
                            0  # If no matches, winrate is 0
                        ]
                    }
                }
            }
        ]

        result = list(players_collection.aggregate(pipeline))

        if result:
            winrate = result[0]["winrate"]
            return jsonify({
                "type": "percentage",
                "value": winrate,
                "unit": "%",
                "description": "Winrate of player " + player_name + " between " + start_date.strftime('%Y-%m-%d') + " and " + end_date.strftime('%Y-%m-%d')
            }), 200
        else:
            return jsonify({
                "type": "percentage",
                "value": 0,
                "unit": "%",
                "description": "Winrate of player " + player_name + " between " + start_date.strftime('%Y-%m-%d') + " and " + end_date.strftime('%Y-%m-%d')
            }), 200

@statistic_bp.route('/playerLongWinstreak', methods=['GET'])
@jwt_required()
def playerLongWinstreak():
    player_name, player, err = _player_or_current()
    if err:
        return err

    return jsonify({
        "type": "number",
        "value": player.get('longest_winstreak', 0),
        "unit": "matches",
        "description": "Longest win streak of player " + player_name
    }), 200

@statistic_bp.route('/playerHighestWinRate', methods=['GET'])
@jwt_required()
def playerHighestWinRate():
        
    # Get month and year from query string
    month = request.args.get('month')
    year = request.args.get('year')

    # Check if the month and year are provided and validate them
    if month:
        try:
            month = int(month)
        except ValueError:
            return jsonify({'error': 'Invalid month format. Use an integer'}), 400
    if year:
        try:
            year = int(year)
        except ValueError:
            return jsonify({'error': 'Invalid year format. Use an integer'}), 400
    else:
        year = datetime.now().year
    
    if month is not None and (month < 1 or month > 12):
        return jsonify({'error': 'Invalid month. Use a number between 1 and 12'}), 400
    
    if year < 1970 or year > datetime.now().year:
        return jsonify({'error': 'Invalid year. Use a number between 1970 and the current year'}), 400
    
    # Calculate the player with the highest win rate in a specific month and year from player collection

    # Find matches in the date range from the player's collection

    pipeline = [
        # 1. Unwind the matches array
        {
            "$unwind": "$matches"
        },
        # 2. Add a field for the converted date object
        {
            "$addFields": {
                "matches.match_date_obj": {
                    "$dateFromString": {
                        "dateString": "$matches.date", # Convert the string date field
                        "format": "%Y-%m-%d",
                        "onError": None, # Handle conversion errors
                        "onNull": None   # Handle null dates
                    }
                }
            }
        },
        # 3. Filter matches by month and year
        {
            "$match": {
                # Ensure the date conversion was successful
                "matches.match_date_obj": {"$ne": None},
                # Apply year and month filters using $expr
                "$expr": {
                    "$and": [
                        # Compare the year of the converted date object
                        {"$eq": [{"$year": "$matches.match_date_obj"}, year]},
                        # Conditionally compare the month if 'month' is provided
                        {"$cond": {
                            "if": {"$ne": [month, None]},
                            "then": {"$eq": [{"$month": "$matches.match_date_obj"}, month]},
                            "else": True # If month is None, this condition is always true
                        }}
                    ]
                }
            }
        },
        # 4. Group by username
        {
            "$group": {
                "_id": "$username",
                "total_matches": {"$sum": 1},
                "total_wins": {"$sum": {"$cond": [{"$eq": ["$matches.is_winner", True]}, 1, 0]}}
            }
        },
        # 5. Calculate the winrate
        {
            "$project": {
                "username": "$_id",
                "total_matches": 1,
                "total_wins": 1,
                "winrate": {
                    "$cond": [
                        {"$gt": ["$total_matches", 0]},
                        {"$multiply": [{"$divide": ["$total_wins", "$total_matches"]}, 100]},
                        0
                    ]
                }
            }
        },
        # 6. Sort by winrate in descending order
        {
            "$sort": {
                "winrate": -1
            }
        },
        # 7. Limit to the first result
        {
            "$limit": 1
        }
    ]


    result = list(players_collection.aggregate(pipeline))

    if result:
        period = (str(month) + "/" if month is not None else "") + str(year)
        return jsonify({
            "type": "percentage",
            "value": result[0]['winrate'],
            "unit": "%",
            "description": "Player with the highest winrate in " + period + ": " + result[0]['username'],
            "details": {
                "username": result[0]['username'],
                "total_matches": result[0]['total_matches'],
                "total_wins": result[0]['total_wins']
            }
        }), 200
    else:
        return jsonify({
            "type": "percentage",
            "value": 0,
            "unit": "%",
            "description": "No matches found for the specified month and year.",
            "details": {}
        }), 200

@statistic_bp.route('/playerGameWins', methods=['GET'])
@jwt_required()
def playerGameWins():
    player_name, _, err = _player_or_current()
    if err:
        return err
    
    # Calculate the game with most wins and with least wins from player collection

    pipeline = [
        # 1. Filter the player by username
        {
            "$match": {
                "username": player_name
            }
        },
        # 2. Unwind the matches array
        {
            "$unwind": "$matches"
        },
        # 3. Group by game_id
        {
            "$group": {
                "_id": "$matches.game_id",
                "total_wins": {"$sum": {"$cond": [{"$eq": ["$matches.is_winner", True]}, 1, 0]}}
            }
        },
        # 4. Sort by total_wins in descending order
        {
            "$sort": {
                "total_wins": -1
            }
        }
    ]

    result = list(players_collection.aggregate(pipeline))

    if result:
        # Get the games' names from the game collection
        best_game = games_collection.find_one({"bgg_id": result[0]["_id"]})
        worst_game = games_collection.find_one({"bgg_id": result[-1]["_id"]})
        
        best_game_name = best_game["name"] if best_game else "Unknown"
        worst_game_name = worst_game["name"] if worst_game else "Unknown"
        return jsonify({
            "type": "comparison",
            "value": [
                {
                    "name": best_game_name,
                    "game_id": result[0]["_id"],
                    "total_wins": result[0]["total_wins"],
                    "status": "best"
                },
                {
                    "name": worst_game_name,
                    "game_id": result[-1]["_id"],
                    "total_wins": result[-1]["total_wins"],
                    "status": "worst"
                }
            ],
            "unit": "wins",
            "description": "Best and worst game played by player " + player_name
        }), 200
    else: 
        return jsonify({
            "type": "comparison",
            "value": [],
            "unit": "wins",
            "description": "No matches found for player " + player_name,
        }), 404
    
### GAME STATS ###

@statistic_bp.route('/gameCoopWinRate', methods=['GET'])
@jwt_required()
def gameCoopWinRate():

    # This route return the winrate of cooperative games for all the coop games in the collection if no game_id is provided
    
    # Calculate the win rate of cooperative matches for a specific game from game collection

    game_name = request.args.get('game_name')

    if not game_name:
        pipeline = [
            # 1. Filter the games by is_cooperative
            {
                "$match": {
                    "is_cooperative": True
                }
            },
            # 2. Unwind the matches array
            {
                "$unwind": "$matches"
            },
            # 3. Group by game_id
            {
                "$group": {
                    "_id": "$bgg_id",
                    "total_matches": {"$sum": 1},
                    "total_wins": {"$sum": {"$cond": [ {"$gt": [{"$size": "$matches.winner"}, 0]},
                            1,
                            0]}}
                }
            },
            # 4. Calculate the winrate
            {
                "$project": {
                    "game_id": "$_id",
                    "total_matches": 1,
                    "total_wins": 1,
                    "winrate": {
                        "$cond": [
                            {"$gt": ["$total_matches", 0]},
                            {"$multiply": [{"$divide": ["$total_wins", "$total_matches"]}, 100]},
                            0
                        ]
                    }
                }
            },
            # 5. Sort by winrate in descending order
            {
                "$sort": {
                    "winrate": -1
                }
            },
            # 6. Limit to the top 5
            {
                "$limit": 5
            }
        ]
    else: 
        pipeline = [
            # 1. Filter the games by game_name
            {
                "$match": {
                    "name": game_name,
                    "is_cooperative": True
                }
            },
            # 2. Unwind the matches array
            {
                "$unwind": "$matches"
            },
            # 3. Group by game_id
            {
                "$group": {
                    "_id": "$bgg_id",
                    "total_matches": {"$sum": 1},
                    "total_wins": {"$sum": {"$cond": [ {"$gt": [{"$size": "$matches.winner"}, 0]},
                            1,
                            0]}}
                }
            },
            # 4. Calculate the winrate
            {
                "$project": {
                    "game_id": "$_id",
                    "total_matches": 1,
                    "total_wins": 1,
                    "winrate": {
                        "$cond": [
                            {"$gt": ["$total_matches", 0]},
                            {"$multiply": [{"$divide": ["$total_wins", "$total_matches"]}, 100]},
                            0
                        ]
                    }
                }
            }
        ]

    result = list(games_collection.aggregate(pipeline))

    if result:
        for game in result:
            game_data = games_collection.find_one({"bgg_id": game["game_id"]})
            game["name"] = game_data["name"] if game_data else "Unknown"
            # Remove the game_id from the result
            del game["game_id"]
        
        return jsonify({
            "type": "list",
            "value": result,
            "description": "Top 5 cooperative games winrate"
        }), 200
    else:
        return jsonify({
            "type": "list",
            "value": [],
            "description": "No cooperative games found"
        }), 200

@statistic_bp.route('/gameNumMatch', methods=['GET'])
@jwt_required()
def gameNumMatch():    
        # Calculate the number of matches for a specific game from game collection
    
        pipeline = [
            # 1. Unwind the matches array
            {
                "$unwind": "$matches"
            },
            # 2. Group by game_id
            {
                "$group": {
                    "_id": "$bgg_id",
                    "total_matches": {"$sum": 1}
                }
            },
            # 3. Sort by total_matches in descending order
            {
                "$sort": {
                    "total_matches": -1
                }
            }
        ]
    
        result = list(games_collection.aggregate(pipeline))
    
        if result:

            # Get the games' names from the game collection
            most_played = games_collection.find_one({"bgg_id": result[0]["_id"]})
            least_played = games_collection.find_one({"bgg_id": result[-1]["_id"]})
            
            most_played_name = most_played["name"] if most_played else "Unknown"
            least_played_name = least_played["name"] if least_played else "Unknown"
        

            return jsonify({
                "type": "comparison",
                "value": [
                    {
                        "name": most_played_name,
                        "game_id": result[0]["_id"],
                        "total_matches": result[0]["total_matches"],
                        "status": "most"
                    },
                    {
                        "name": least_played_name,
                        "game_id": result[-1]["_id"],
                        "total_matches": result[-1]["total_matches"],
                        "status": "least"
                    }
                ],
                "description": "Most and least played games",
            }), 200
        else:
            return jsonify({
                "type": "comparison",
                "value": [],
                "description": "No matches found",
            }), 200
        
@statistic_bp.route('/gameAvgDuration', methods=['GET'])
@jwt_required()
def gameAvgDuration():

    # Get game from query string
    game_name = request.args.get('game_name')

    if not game_name:
        # Retourn the top 3 games with the highest average duration
        pipeline = [
            # 1. Unwind the matches array
            {
                "$unwind": "$matches"
            },
            # 2. Group by game_id
            {
                "$group": {
                    "_id": "$bgg_id",
                    "average_duration": {"$avg": {"$toInt": "$matches.game_duration"}}
                }
            },
            # 3. Sort by average_duration in descending order
            {
                "$sort": {
                    "average_duration": -1
                }
            },
            # 4. Limit to the top 3
            {
                "$limit": 3
            }
        ]
    else:
        pipeline = [
            # 1. Filter the games by game_name
            {
                "$match": {
                    "name": game_name
                }
            },
            # 2. Unwind the matches array
            {
                "$unwind": "$matches"
            },
            # 3. Group by game_id
            {
                "$group": {
                    "_id": "$bgg_id",
                    "average_duration": {"$avg": {"$toInt": "$matches.game_duration"}}
                }
            }
        ]
    
    result = list(games_collection.aggregate(pipeline))

    if result:
        # Add game names to results
        for game in result:
            game_data = games_collection.find_one({"bgg_id": game["_id"]})
            game["name"] = game_data["name"] if game_data else "Unknown"
            game["average_duration"] = round(game["average_duration"] or 0, 1)

        if game_name:
            return jsonify({
                "type": "number",
                "value": result[0]["average_duration"],
                "unit": "minutes",
                "description": f"Average duration for {game_name}"
            }), 200
        else:
            return jsonify({
                "type": "list",
                "value": result,
                "unit": "minutes",
                "description": "Games with longest average duration"
            }), 200
    else:
        return jsonify({
            "type": "number",
            "value": 0,
            "unit": "minutes",
            "description": f"No data available for {game_name if game_name else 'any game'}"
        }), 200


@statistic_bp.route('/gameBestValue', methods=['GET'])
@jwt_required()
def gameBestValue():

    # Get top 3 games with the best price/tot_hours_played ratio

    pipeline = [
        {
            '$match': { # Filter out documents where price is null or doesn't exist
                'price': {'$ne': None, '$exists': True},
                'isGifted': {'$ne': True} # Exclude gifted games
            }
        },
        {
            '$unwind': '$matches'
        },
        {
            '$group': {
                '_id': '$bgg_id',
                'name': {'$first': '$name'},
                'price': {'$first': '$price'},
                'total_minutes_played': {'$sum': {"$toInt":'$matches.game_duration'}}
            }
        },
        {
            '$addFields': {
                 # Calculate total hours played
                'total_hours_played': {'$divide': ['$total_minutes_played', 60]}
            }
        },
        {
            '$project': {
                'name': 1,
                'price': 1,
                'price_per_hour': {'$cond': [
                    {'$gt': ['$total_hours_played', 0]}, 
                    {'$round': [{'$divide': ['$price', '$total_hours_played']}, 2]},
                    None
                ]}
            }
        },
        {
           '$match': { # Filter out results where price_per_hour couldn't be calculated (e.g., 0 hours)
               'price_per_hour': {'$ne': None}
           }
        },
        {
            '$sort': {'price_per_hour': 1}
        },
        {
            '$limit': 3
        }
    ]

    result = list(games_collection.aggregate(pipeline))

    if result:
        return jsonify({
            "type": "list",
            "value": result,
            "description": "Top 3 games with the best price/tot_hours_played ratio"
        }), 200
    else:
        return jsonify({
            "type": "list",
            "value": [],
            "description": "No games found"
        }), 200
    
@statistic_bp.route('/gameHighestScore', methods=['GET'])
@jwt_required()
def gameHighestScore():
    # Get the game name from query string
    game_name = request.args.get('game_name')

    # Check if the game name is provided
    if not game_name:
        return jsonify({
            "type": "number",
            "value": 0,
            "unit": "points",
            "description": "Missing game name"
        }), 200
    
    game = games_collection.find_one({'name': game_name})

    if not game:
        return jsonify({
            "type": "number",
            "value": 0,
            "unit": "points",
            "description": f"Game {game_name} not found"
        }), 200

    record = _record_score(game)
    if not record.get('score'):
        return jsonify({
            "type": "number",
            "value": 0,
            "unit": "points",
            "description": f"No score recorded yet for {game_name}"
        }), 200

    return jsonify({
        "type": "number",
        "value": record['score'],
        "unit": "points",
        "description": f"Highest score for {game_name} is {record['score']} points by {record.get('name', '')}",
        "details": {
            "player": record.get('name', ''),
            "player_id": record.get('id', '')
        }
    }), 200

@statistic_bp.route('/gameAvgScore', methods=['GET'])
@jwt_required()
def gameAvgScore():

    # Get the game name from query string
    game_name = request.args.get('game_name')

    # Check if the game name is provided
    if not game_name:
        return jsonify({
            "type": "number",
            "value": 0,
            "unit": "points",
            "description": "Missing game name"
        }), 200
    
    game = games_collection.find_one({'name': game_name})

    if not game:
        return jsonify({
            "type": "number",
            "value": 0,
            "unit": "points",
            "description": f"Game {game_name} not found"
        }), 200


    average_score = round(game.get('average_score') or 0, 2)
    return jsonify({
        "type": "number",
        "value": average_score,
        "unit": "points",
        "description": f"Average score for {game_name} is {average_score} points"
    }), 200

utility_bp = Blueprint('utils', __name__)

@utility_bp.route('/importGames', methods=['GET', 'POST'])
@jwt_required()
def importGames():
    # Import games from the BGG collection of the user configured in BGG_USERNAME
    username = os.getenv('BGG_USERNAME')

    if not username:
        return jsonify({'error': 'BGG_USERNAME is not configured on the server'}), 400
    
    try:
        summary = import_games_from_bgg(username)
    except requests.RequestException:
        logger.exception("BGG import failed")
        return jsonify({'error': 'BoardGameGeek is not reachable right now, try again later'}), 502
    except Exception:
        logger.exception("BGG import failed")
        return jsonify({'error': 'Import failed, check the server logs'}), 500

    if summary.get('error'):
        return jsonify({'error': summary['error']}), 502

    return jsonify({
        'message': 'Games imported successfully',
        'games_added': summary.get('games_added', 0),
        'expansions_added': summary.get('expansions_added', 0),
        'skipped': summary.get('skipped', 0),
    }), 200

@utility_bp.route('/setupAchievements', methods=['GET', 'POST'])
@jwt_required()
def setupAchievements():
    try:
        summary = create_achievements()
    except Exception:
        logger.exception("Achievement setup failed")
        return jsonify({'error': 'Achievement setup failed, check the server logs'}), 500
    return jsonify({
        'message': 'Achievements created successfully',
        'created': summary.get('created', 0),
        'skipped': summary.get('skipped', 0),
    }), 200

rulebooks_bp = Blueprint('rulebooks', __name__)

@rulebooks_bp.before_request
def _require_rag():
    if not RAG_ENABLED:
        return jsonify({'error': 'Rulebook features are disabled on this instance (ENABLE_RAG is off)'}), 503

@rulebooks_bp.route('/rulebooks', methods=['GET'])
@jwt_required()
def get_rulebooks():
    try:
        rulebooks_data = []
        for rulebook in rulebooks_collection.find():
            rulebook['_id'] = str(rulebook['_id'])
            rulebooks_data.append(rulebook)
            
        return jsonify(rulebooks_data), 200
    except Exception:
        logger.exception("Failed to fetch rulebooks")
        return jsonify({'error': 'Failed to fetch rulebooks'}), 500

@rulebooks_bp.route('/upload-rulebook', methods=['POST'])
@jwt_required()
def upload_rulebook():
    try:
        current_user = get_jwt_identity()
        
        if 'file' not in request.files:
            return jsonify({'error': 'No file part'}), 400
            
        file = request.files['file']
        
        if file.filename == '':
            return jsonify({'error': 'No file selected'}), 400
            
        if not file.filename.lower().endswith('.pdf'):
            return jsonify({'error': 'File must be PDF'}), 400
            
        game_id = request.form.get('game_id')
        game_name = request.form.get('game_name')
        if not game_id or not game_name:
            return jsonify({'error': 'Missing game'}), 400
        
        unique_filename = _unique_filename(file.filename)
        
        if STORAGE_TYPE == 's3':
            S3Client.put(file, unique_filename, content_type='application/pdf')
            file_url = S3Client.get_url_from_filename(unique_filename)
            import tempfile
            with tempfile.NamedTemporaryFile(delete=False, suffix='.pdf') as temp_file:
                temp_file_path = temp_file.name
                
            S3Client.download(unique_filename, temp_file_path)
            try:
                rag.index_single_pdf(file.filename, index, embedding_provider, temp_file_path)
            finally:
                os.remove(temp_file_path)
        else:
            file_path = os.path.join(current_app.config['UPLOAD_FOLDER'], unique_filename)
            file.save(file_path)
            file_url = f"/uploads/{unique_filename}"
            rag.index_single_pdf(file.filename, index, embedding_provider, file_path)
            
        rulebook_data = {
            'filename': file.filename,
            'file_url': file_url,
            'game_id': game_id,
            'game_name': game_name,
            'uploaded_by': current_user,
            'uploaded_at': datetime.now(),
            'original_uploader': current_user
        }
        
        rulebooks_collection.insert_one(rulebook_data)
        
        return jsonify({'message': 'Rulebook uploaded successfully', 'file_url': file_url}), 200
    except Exception:
        logger.exception("Rulebook upload failed")
        return jsonify({'error': 'Rulebook upload failed, check the server logs'}), 500

@rulebooks_bp.route('/rulebook/<rulebook_id>', methods=['DELETE'])
@jwt_required()
def delete_rulebook(rulebook_id):
    try:
        current_user = get_jwt_identity()
        
        try:
            rulebook = rulebooks_collection.find_one({'_id': ObjectId(rulebook_id)})
        except InvalidId:
            return jsonify({'error': 'Invalid rulebook id'}), 400
        
        if not rulebook:
            return jsonify({'error': 'Rulebook not found'}), 404
            
        if rulebook['uploaded_by'] != current_user:
            return jsonify({'error': 'Unauthorized to delete this rulebook'}), 403
            
        rulebooks_collection.delete_one({'_id': ObjectId(rulebook_id)})
        
        rag.clear_namespace(index, rag.create_safe_namespace(rulebook['filename']))

        if STORAGE_TYPE == 'local':
            filename = os.path.basename(rulebook['file_url'])
            file_path = os.path.join(current_app.config['UPLOAD_FOLDER'], filename)
            if os.path.exists(file_path):
                os.remove(file_path)
        elif STORAGE_TYPE == 's3':
            file_url = rulebook['file_url']
            if file_url:
                filename = file_url.split('/')[-1]
                S3Client.delete(filename)
                
        return jsonify({'message': 'Rulebook deleted successfully'}), 200
    except Exception:
        logger.exception("Rulebook delete failed")
        return jsonify({'error': 'Rulebook delete failed, check the server logs'}), 500

@rulebooks_bp.route('/rulebook/<rulebook_id>', methods=['GET'])
@jwt_required()
def get_rulebook(rulebook_id):
    try:
        try:
            rulebook = rulebooks_collection.find_one({'_id': ObjectId(rulebook_id)})
        except InvalidId:
            return jsonify({'error': 'Invalid rulebook id'}), 400
        
        if not rulebook:
            return jsonify({'error': 'Rulebook not found'}), 404
            
        rulebook['_id'] = str(rulebook['_id'])
        
        return jsonify(rulebook), 200
    except Exception:
        logger.exception("Failed to fetch rulebook")
        return jsonify({'error': 'Failed to fetch rulebook'}), 500

@rulebooks_bp.route('/rulebook-chat', methods=['POST'])
@jwt_required()
def rulebook_chat():
    try:
        data = request.get_json(silent=True) or {}
        query = (data.get('query') or '').strip()
        rulebook_id = data.get('rulebook_id')
        include_context = bool(data.get('include_context', False))
        
        if not query:
            return jsonify({'error': 'No query provided'}), 400
        
        if not rulebook_id:
            return jsonify({'error': 'No rulebook ID provided'}), 400
        
        try:
            rulebook = rulebooks_collection.find_one({'_id': ObjectId(rulebook_id)})
        except InvalidId:
            return jsonify({'error': 'Invalid rulebook id'}), 400
        
        if not rulebook:
            return jsonify({'error': 'Rulebook not found'}), 404
        
        namespace = rag.create_safe_namespace(rulebook.get('filename', ''))
        
        top_matches = rag.query_index(query, [namespace], index, embedding_provider)
        
        if not top_matches:
            response_payload = {
                'answer': "I couldn't find any relevant information in this rulebook to answer your question. Please try rephrasing your query or check if this rulebook contains information about this topic.",
                'page_refs': []
            }
            if include_context:
                response_payload['context'] = ""
            return jsonify(response_payload), 200
        
        context, page_refs = rag.display_search_results(top_matches)
        
        serializable_page_refs = [{"page": str(ref["page"]), "file": str(ref["file"])} for ref in page_refs]
        
        if not isinstance(context, str):
            context = str(context)
        
        answer = rag.query_llm(query, context, page_refs)
        if not isinstance(answer, str):
            answer = str(answer)
        
        response_payload = {
            'answer': answer,
            'page_refs': serializable_page_refs
        }
        if include_context:
            response_payload['context'] = context
        
        return jsonify(response_payload), 200
        
    except Exception:
        logger.exception("Error in rulebook chat")
        return jsonify({
            'error': 'An error occurred while processing your request',
            'message': 'An error occurred while processing your request'
        }), 500
    
scoresheets_bp = Blueprint('scoreSheet', __name__)

SCORESHEETS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "scoresheets")
SCORESHEET_SUFFIX = '_score_sheet.json'

def _scoresheet_filename(game_name):
    # The game name becomes part of a filesystem path: keep it to a safe basename
    safe = secure_filename(game_name)
    if not safe:
        return None
    return f"{safe}{SCORESHEET_SUFFIX}"

@scoresheets_bp.route('/scoreSheets', methods=['GET'])
@jwt_required()
def get_score_sheets():
    try:
        os.makedirs(SCORESHEETS_DIR, exist_ok=True)

        scoresheets = [f[:-len(SCORESHEET_SUFFIX)] for f in os.listdir(SCORESHEETS_DIR) if f.endswith(SCORESHEET_SUFFIX)]
        return jsonify(sorted(scoresheets)), 200
    except Exception:
        logger.exception("Failed to list score sheets")
        return jsonify({'error': 'Failed to list score sheets'}), 500

@scoresheets_bp.route('/scoreSheet/<sheet_name>', methods=['GET'])
@jwt_required()
def get_score_sheet(sheet_name):
    try:
        filename = _scoresheet_filename(sheet_name)
        if not filename or not os.path.exists(os.path.join(SCORESHEETS_DIR, filename)):
            return jsonify({'error': 'Score sheet not found'}), 404
        
        return send_from_directory(SCORESHEETS_DIR, filename, mimetype='application/json')

    except Exception:
        logger.exception("Failed to read score sheet")
        return jsonify({'error': 'Failed to read score sheet'}), 500
    
@scoresheets_bp.route('/upload-scoreSheet', methods=['POST'])
@jwt_required()
def upload_score_sheet():
    try:
        data = request.get_json(silent=True)

        if not data or not isinstance(data, dict):
            return jsonify({'error': 'No scoresheet provided'}), 400

        game_name = (data.get('game_name') or '').strip()
        if not game_name:
            return jsonify({'error': 'No game name provided'}), 400
        fields = data.get('fields')
        if not isinstance(fields, list) or not fields:
            return jsonify({'error': 'A score sheet needs at least one field'}), 400
        if any(not isinstance(f, dict) or not (f.get('label') or '').strip() for f in fields):
            return jsonify({'error': 'Every field needs a label'}), 400
        
        file_name = _scoresheet_filename(game_name)
        if not file_name:
            return jsonify({'error': 'Invalid game name'}), 400
        
        os.makedirs(SCORESHEETS_DIR, exist_ok=True)

        file_path = os.path.join(SCORESHEETS_DIR, file_name)
        
        with open(file_path, 'w', encoding='utf-8') as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

        return jsonify({'message': 'Score sheet uploaded successfully', 'file_url': f"/scoresheets/{file_name}"}), 200

    except Exception:
        logger.exception("Failed to save score sheet")
        return jsonify({'error': 'Failed to save score sheet'}), 500
