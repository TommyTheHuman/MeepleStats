import logging
import os
import requests
import time
import xml.etree.ElementTree as ET

from .db import games_collection

logger = logging.getLogger(__name__)

BGG_API = 'https://boardgamegeek.com/xmlapi2'
COOPERATIVE_MECHANIC_ID = '2023'
MAX_202_RETRIES = 10


def _bgg_headers():
    headers = {}
    bgg_token = os.getenv('BGG_API_KEY')
    if bgg_token:
        headers['Authorization'] = f'Bearer {bgg_token}'
    return headers


def _bgg_get(url, headers):
    response = requests.get(url, headers=headers, timeout=30)
    retries = 0
    # BGG answers 202 while it prepares the response: poll a few times before giving up
    while response.status_code == 202 and retries < MAX_202_RETRIES:
        retries += 1
        time.sleep(2)
        response = requests.get(url, headers=headers, timeout=30)
    return response


def _text(item, tag):
    node = item.find(tag)
    return node.text if node is not None else None


def _attr(item, tag, default=''):
    node = item.find(tag)
    return node.attrib.get('value', default) if node is not None else default


def parse_bgg_item(item, item_type='base'):
    """Convert a BGG <item> XML element into the game document stored in MongoDB."""
    name_node = item.find("name[@type='primary']")
    if name_node is None:
        name_node = item.find('name')
    return {
        'bgg_id': item.attrib['id'],
        'name': name_node.attrib['value'] if name_node is not None else f"BGG {item.attrib['id']}",
        'type': item_type,
        'min_players': _attr(item, 'minplayers', '0'),
        'max_players': _attr(item, 'maxplayers', '0'),
        'average_duration': _attr(item, 'playingtime', '0'),
        'image': {
            'url': _text(item, 'image'),
            'thumbnail': _text(item, 'thumbnail'),
        },
        'is_cooperative': item.find(f"link[@id='{COOPERATIVE_MECHANIC_ID}']") is not None,
        'expansions': [],
        'description': _text(item, 'description'),
        'matches': [],
        'record_score_by_player': {'id': '', 'name': '', 'score': 0},
        'average_score': 0,
    }


def import_games_from_bgg(username):
    """Import owned games and expansions from a BGG collection.

    Returns a summary dict: {games_added, expansions_added, skipped, error}.
    """
    headers = _bgg_headers()
    summary = {'games_added': 0, 'expansions_added': 0, 'skipped': 0, 'error': None}

    # Base games first, so expansions can be linked to them
    url_collection = f'{BGG_API}/collection?username={username}&own=1&excludesubtype=boardgameexpansion'
    response = _bgg_get(url_collection, headers)
    if response.status_code != 200:
        logger.error("BGG collection request failed (%s): %s", response.status_code, response.text[:200])
        summary['error'] = f'BGG collection request failed with status {response.status_code}'
        return summary
    parse_collection(response.text, headers, summary, expansions=False)

    url_collection_exp = f'{BGG_API}/collection?username={username}&own=1&subtype=boardgameexpansion'
    response = _bgg_get(url_collection_exp, headers)
    if response.status_code != 200:
        logger.error("BGG expansion collection request failed (%s): %s", response.status_code, response.text[:200])
        summary['error'] = f'BGG expansion collection request failed with status {response.status_code}'
        return summary
    parse_collection(response.text, headers, summary, expansions=True)
    return summary


def parse_collection(xml, headers, summary, expansions=False):
    root = ET.fromstring(xml)
    game_ids = [game.attrib['objectid'] for game in root.findall('item')]
    if not game_ids:
        logger.info("No %s found in the BGG collection.", 'expansions' if expansions else 'games')
        return
    # The thing endpoint accepts at most 20 ids per request
    for i in range(0, len(game_ids), 20):
        request_games(','.join(game_ids[i:i + 20]), headers, summary, expansions)


def request_games(game_ids, headers, summary, expansions):
    response = _bgg_get(f'{BGG_API}/thing?id={game_ids}', headers)
    if response.status_code != 200:
        logger.error("BGG thing request failed (%s) for ids %s", response.status_code, game_ids)
        return
    root = ET.fromstring(response.text)
    for item in root.findall('item'):
        game_data = parse_bgg_item(item, 'expansion' if expansions else 'base')
        if games_collection.find_one({'bgg_id': game_data['bgg_id']}) is not None:
            summary['skipped'] += 1
        else:
            games_collection.insert_one(game_data)
            summary['expansions_added' if expansions else 'games_added'] += 1

        if expansions:
            _link_expansion_to_base_game(item, game_data['bgg_id'])


def _link_expansion_to_base_game(expansion_item, expansion_id):
    base_game_id = None
    for link in expansion_item.findall('link'):
        if link.attrib.get('type') == 'boardgameexpansion' and link.attrib.get('inbound') == 'true':
            base_game_id = link.attrib['id']
            break
    if base_game_id is None:
        return
    games_collection.update_one({'bgg_id': base_game_id}, {'$addToSet': {'expansions': expansion_id}})