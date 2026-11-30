from datetime import datetime

from bson import ObjectId
from .db import achievements_collection, players_collection

def check_update_achievements(player_ids, match_doc):
  # Get all the player in the match

  player_ids = [ObjectId(player_id) for player_id in player_ids]

  players = list(players_collection.find({"_id": {"$in": player_ids}}))

  achievements = list(achievements_collection.find())

  # For each player in the match check if they have achieved any achievements
  for player in players:
    player.setdefault("achievements", [])
    changed = False
    for achievement in achievements:
      if "levels" in achievement["criteria"]:
        # The achievement has levels, check the unlocked level
        player_achievements = player.get("achievements", [])
        unlocked_level = None
        for p_achievement in player_achievements:
          if achievement["_id"] == p_achievement.get("achievement_id"):
            if p_achievement.get("level") == "gold":
              unlocked_level = p_achievement.get("level")
              break
        
        # If the player has already achieved the highest level, skip the achievement
        if unlocked_level == "gold":
          continue
      else: 
        # Check if the player has already achieved the achievement
        if any(p_ach.get("achievement_id") == achievement["_id"] for p_ach in player.get("achievements", [])):
          continue

      # Check the criteria for the achievement is met
      add_achievement, achievement_met = check_achievement(player, match_doc, achievement)
      if add_achievement:
        # Find the achievement in the player's achievements to update it
        found = False
        for idx, p_achievement in enumerate(player.get("achievements", [])):
          if p_achievement.get("achievement_id") == achievement["_id"]:
            player["achievements"][idx] = achievement_met
            found = True
            break
        if not found:
          # The player has not achieved the achievement before
          player["achievements"].append(achievement_met)
        changed = True
    if changed:
      players_collection.update_one({'_id': player['_id']}, {'$set': {'achievements': player['achievements']}})


def is_level_upgrade(current_level, new_level):
  levels = ["bronze", "silver", "gold"]
  if current_level is None:
    return True
  else:
    return levels.index(new_level) > levels.index(current_level)

def check_achievement(player, match, achievement):
  # Check the criteria for the achievement
  if achievement["criteria"]["type"] == "total_matches":
    # Check for the tier of the achievement
    unlocked_level = None
    player_achievements = player.get("achievements", {})
    for p_achievement in player_achievements:
      if achievement["_id"] == p_achievement.get("achievement_id"):
        unlocked_level = p_achievement.get("level")
        break
    
    # Check the possible new level of the achievement
    new_level = None
    # Get all the trasholds
    thresholds = achievement["criteria"]["levels"]
    for level, threshold in thresholds.items():
      if player.get("total_matches", 0) >= threshold:
        new_level = level
      else:
        break
    
    ach_to_append = {
      "achievement_id": achievement["_id"],
      "level": new_level,
      "unlocked_at": datetime.now(),
      "image": achievement["badges"].get(new_level),
      "description": achievement["description"]
    }

    if new_level is None:
      return False, None
    else:
      return is_level_upgrade(unlocked_level, new_level), ach_to_append

  elif achievement["criteria"]["type"] == "win_streak":
    if player.get("winstreak", 0) >= achievement["criteria"]["threshold"]:
      ach_to_append = {
        "achievement_id": achievement["_id"],
        "unlocked_at": datetime.now(),
        "image": achievement["image"],
        "description": achievement["description"]
      }
      return True, ach_to_append  
    else :
      return False, None
  
  elif achievement["criteria"]["type"] == "cooperative_wins":
    # Check for the tier of the achievement
    player_achievements = player.get("achievements", {})
    unlocked_level = None
    for p_achievement in player_achievements:
      if achievement["_id"] == p_achievement.get("achievement_id"):
        unlocked_level = p_achievement.get("level")
        break
    
    # Check the possible new level of the achievement
    new_level = None
    # Get all the trasholds
    thresholds = achievement["criteria"]["levels"]
    for level, threshold in thresholds.items():
      if player.get("wins", 0) - player.get("num_competitive_win", 0) >= threshold:
        new_level = level
      else:
        break
    
    ach_to_append = {
      "achievement_id": achievement["_id"],
      "level": new_level,
      "unlocked_at": datetime.now(),
      "image": achievement["badges"].get(new_level),
      "description": achievement["description"]
    }

    if new_level is None:
      return False, None
    else:
      return is_level_upgrade(unlocked_level, new_level), ach_to_append

  elif achievement["criteria"]["type"] == "unique_games_played":
    # Get the number of matches and count the unique game ids
    matches = list(player.get("matches", []))
    unique_games = len(set([match["game_id"] for match in matches]))
    if unique_games >= achievement["criteria"]["threshold"]:
      ach_to_append = {
        "achievement_id": achievement["_id"],
        "unlocked_at": datetime.now(),
        "image": achievement["image"],
        "description": achievement["description"]
      }
      return True, ach_to_append
    else:
      return False, None
    
  elif achievement["criteria"]["type"] == "exact_score":
    # Only score-based competitive matches count
    if match.get("is_cooperative") or match.get("is_team_match") or match.get("use_manual_winner"):
      return False, None
    me = next((p for p in match.get("players", []) if p.get("id") == str(player["_id"])), None)
    if me is not None and me.get("score") == achievement["criteria"]["threshold"]:
      ach_to_append = {
        "achievement_id": achievement["_id"],
        "unlocked_at": datetime.now(),
        "image": achievement["image"],
        "description": achievement["description"]
      }
      return True, ach_to_append
    else:
      return False, None
  
  elif achievement["criteria"]["type"] in ("jack_of_all_trades", "wins_in_different_games"):
    # Get the matches of the player 
    matches = player.get("matches", [])

    # Count the number of unique games the player has won
    unique_games = len(set(match["game_id"] for match in matches if match.get("is_winner")))
    if unique_games >= achievement["criteria"]["threshold"]:
      ach_to_append = {
        "achievement_id": achievement["_id"],
        "unlocked_at": datetime.now(),
        "image": achievement["image"],
        "description": achievement["description"]
      }
      return True, ach_to_append
    else:
      return False, None
    
  elif achievement["criteria"]["type"] == "win_by_one_point":
    # Only meaningful for score-based competitive matches with at least two players
    if match.get("is_cooperative") or match.get("is_team_match") or match.get("use_manual_winner"):
      return False, None
    players = match.get("players", [])
    if len(players) < 2:
      return False, None

    top_scores = sorted(((p.get("score") or 0, p.get("id")) for p in players), reverse=True)[:2]
    # Only assign the achievement to the player with the highest score
    if (top_scores[0][0] - top_scores[1][0] == 1) and (top_scores[0][1] == str(player["_id"])):
      ach_to_append = {
        "achievement_id": achievement["_id"],
        "unlocked_at": datetime.now(),
        "image": achievement["image"],
        "description": achievement["description"]
      }
      return True, ach_to_append
    else:
      return False, None
  
  elif achievement["criteria"]["type"] == "all_wins_in_night":
    # All matches won on the same day as the logged match (not necessarily today)
    match_date = match.get("date")
    if not match_date:
      return False, None
    matches = list(player.get("matches", []))
    same_night_matches = [m for m in matches if m.get("date") == match_date]
    if len(same_night_matches) >= achievement["criteria"]["threshold"] and all(m.get("is_winner") for m in same_night_matches):
      ach_to_append = {
        "achievement_id": achievement["_id"],
        "unlocked_at": datetime.now(),
        "image": achievement["image"],
        "description": achievement["description"]
      }
      return True, ach_to_append
    else:
      return False, None
  else:
    return False, None