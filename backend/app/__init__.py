# app/__init__.py
from flask import Flask
from flask_jwt_extended import JWTManager
from flask_cors import CORS
from datetime import timedelta
from dotenv import load_dotenv
import os
from dotenv import find_dotenv

def create_app():
    app = Flask(__name__)

    dotenv_path = find_dotenv()
    if dotenv_path:
        load_dotenv(dotenv_path, override=True)
    else:
        app.logger.warning(".env file not found, relying on process environment variables")

    jwt_storage = os.getenv('JWT_STORAGE', 'cookie')
    try:
        token_expiry_days = int(os.getenv('JWT_ACCESS_TOKEN_EXPIRES', 28))
    except ValueError:
        token_expiry_days = 28

    app.config['JWT_SECRET_KEY'] = os.getenv('JWT_SECRET_KEY')
    if not app.config['JWT_SECRET_KEY']:
        raise RuntimeError("JWT_SECRET_KEY is not set: refusing to start without a signing secret")
    app.config['JWT_ACCESS_TOKEN_EXPIRES'] = timedelta(days=token_expiry_days)
    # Where flask-jwt-extended looks for the token; defaults follow JWT_STORAGE
    app.config['JWT_TOKEN_LOCATION'] = os.getenv('JWT_TOKEN_LOCATION') or ('cookies' if jwt_storage == 'cookie' else 'headers')
    app.config['JWT_COOKIE_SECURE'] = os.getenv('JWT_COOKIE_SECURE', 'True').lower() in ['true', '1', 't']
    app.config['JWT_ACCESS_COOKIE_NAME'] = os.getenv('JWT_ACCESS_COOKIE_NAME', 'jwt_token')
    app.config['UPLOAD_FOLDER'] = os.path.join(app.root_path, os.getenv('UPLOAD_FOLDER', 'uploads'))
    app.config['JWT_COOKIE_CSRF_PROTECT'] = os.getenv('JWT_COOKIE_CSRF_PROTECT', 'False').lower() in ['true', '1', 't']
    app.config['MAX_CONTENT_LENGTH'] = 300 * 1024 * 1024
    
    JWTManager(app)

    cors_origin = os.getenv('CORS_ORIGIN')
    if cors_origin:
        cors_origins = [origin.strip() for origin in cors_origin.split(',')]
        app.logger.info("Setting CORS origins: %s", cors_origins)
        CORS(app, resources={r"/*": {"origins": cors_origins}}, supports_credentials=True)
    else:
        app.logger.warning("No CORS origin specified, allowing all origins")
        CORS(app, supports_credentials=True)

    # route imports
    with app.app_context():
        from .routes import auth_bp as auth_blueprint
        from .routes import data_bp as data_blueprint
        from .routes import statistic_bp as statistic_blueprint
        from .routes import utility_bp as utility_blueprint
        from .routes import rulebooks_bp as rulebooks_blueprint
        from .routes import scoresheets_bp as scoresheets_blueprint
        from .routes import bgg_bp as bgg_blueprint
        app.register_blueprint(auth_blueprint)
        app.register_blueprint(data_blueprint)
        app.register_blueprint(statistic_blueprint)
        app.register_blueprint(utility_blueprint)
        app.register_blueprint(rulebooks_blueprint)
        app.register_blueprint(scoresheets_blueprint)
        app.register_blueprint(bgg_blueprint)

    return app