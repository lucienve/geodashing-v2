"""Script to generate a game summary using Gemini via API key or ADC."""

import argparse
import collections.abc
import configparser
import json
import os
import sys
import tempfile
import typing
import urllib.error
import urllib.request

import google.auth
import google.auth.exceptions
import google.genai
import google.genai.errors
import google.genai.types
import mysql.connector
import mysql.connector.cursor

import backend.scripts.db_utils
import backend.scripts.logging_utils

LOGGER = backend.scripts.logging_utils.get_script_logger("generate_summary")


class LogEntry(typing.TypedDict):
    """Represents a structured player dashpoint log entry."""
    dp_id: str
    username: str
    city: str
    photos: list[dict[str, str]]
    notes: str | None


class TextContentDict(typing.TypedDict):
    """Represents a text content block in an Interaction step."""
    type: typing.Literal["text"]
    text: str


class ImageContentDict(typing.TypedDict):
    """Represents an image content block with a URI reference in an Interaction step."""
    type: typing.Literal["image"]
    uri: str
    mime_type: str


ContentItem = TextContentDict | ImageContentDict


class UserInputStepDict(typing.TypedDict):
    """Represents a user input step in the interaction timeline."""
    type: typing.Literal["user_input"]
    content: list[ContentItem]


class ModelOutputStepDict(typing.TypedDict):
    """Represents a model output step in the interaction timeline."""
    type: typing.Literal["model_output"]
    content: list[TextContentDict]


InteractionStep = UserInputStepDict | ModelOutputStepDict


class UploadContext(typing.TypedDict):
    """Context container for local and uploaded GenAI files."""
    client: google.genai.Client
    local_temp_files: list[str]
    uploaded_ai_files: list[google.genai.types.File]


class PromptSources(typing.TypedDict):
    """Filesystem paths for static system instructions and few-shot examples."""
    instructions_path: str
    examples_dir: str


class UsageLogContext(typing.TypedDict):
    """Metadata attached to structured Gemini usage and cache telemetry logs."""
    operation: str
    model: str
    thinking_level: str
    cache_writes_enabled: bool


def configure_environment(config_path: str) -> dict[str, str | None]:
    """Loads Gemini config from `config.ini` and sets credential env vars.

    Args:
        config_path: Path to `backend/config.ini`.

    Returns:
        Dict with `model_name`, `project_id`, `thinking_level`, `eval_model`,
        and `api_key`.

    Raises:
        FileNotFoundError: If `config_path` does not exist.
        ValueError: If `GEMINI_MODEL` is missing under `[gemini]`.
    """
    if not os.path.exists(config_path):
        raise FileNotFoundError(f"Config not found at {config_path}")

    config = configparser.ConfigParser()
    config.read(config_path)

    if 'mail' in config and 'GOOGLE_APPLICATION_CREDENTIALS' in config['mail']:
        creds_path = config['mail']['GOOGLE_APPLICATION_CREDENTIALS'].strip(
            '"\'')
        os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = creds_path

    model_name = None
    project_id = None
    thinking_level = "high"
    eval_model: str | None = None
    api_key = None

    # Support loading API key, model, project ID, and thinking level from config.ini
    if 'gemini' in config:
        model_name = config['gemini'].get('GEMINI_MODEL')
        if model_name:
            model_name = model_name.strip('"\'')
        api_key = config['gemini'].get('GEMINI_API_KEY')
        if api_key:
            api_key = api_key.strip('"\'')
            os.environ['GEMINI_API_KEY'] = api_key
        project_id = config['gemini'].get('GEMINI_PROJECT_ID')
        if project_id:
            project_id = project_id.strip('"\'')
        raw_thinking = config['gemini'].get('GEMINI_THINKING_LEVEL')
        if raw_thinking and raw_thinking.strip('"\''):
            thinking_level = raw_thinking.strip('"\'').lower()
        raw_eval_model = config['gemini'].get('GEMINI_EVAL_MODEL')
        if raw_eval_model and raw_eval_model.strip('"\'').strip():
            eval_model = raw_eval_model.strip('"\'').strip()

    if not model_name:
        raise ValueError(
            "GEMINI_MODEL must be explicitly defined under the [gemini] section "
            "of config.ini.")

    return {
        "model_name": model_name,
        "project_id": project_id,
        "thinking_level": thinking_level,
        "eval_model": eval_model,
        "api_key": api_key
    }


def get_gemini_client(ai_config: dict[str, str | None]) -> google.genai.Client:
    """Builds a GenAI client using `GEMINI_API_KEY` or ADC with quota project."""
    api_key = ai_config.get('api_key') or os.environ.get('GEMINI_API_KEY')
    if api_key:
        return google.genai.Client(api_key=api_key)

    project_id = ai_config.get('project_id')
    try:
        creds, default_project = google.auth.default()
        target_project = project_id or default_project
        if target_project and hasattr(creds, 'with_quota_project'):
            creds = creds.with_quota_project(target_project)
    except google.auth.exceptions.DefaultCredentialsError:
        creds = None

    return google.genai.Client(credentials=creds)


def download_file_to_temp(url: str) -> str | None:
    """Downloads a file via HTTP to a local temporary file."""
    try:
        req = urllib.request.Request(url,
                                     headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=10) as response:
            image_bytes = response.read()

        ext = url.split('.')[-1].lower().split('?')[0] if '.' in url else 'jpg'
        if ext not in ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']:
            ext = 'jpg'

        with tempfile.NamedTemporaryFile(suffix=f".{ext}",
                                         delete=False) as temp_file:
            temp_file.write(image_bytes)
            return temp_file.name
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        LOGGER.warning("Failed to download image %s: %s", url, err)
        return None


def get_nearest_city(cursor: mysql.connector.cursor.MySQLCursor, lat: float,
                     lon: float) -> str:
    """Finds the nearest major city to the given coordinates."""
    query = """
        SELECT name, admin_name, country_name
        FROM major_cities
        ORDER BY ST_Distance_Sphere(location, ST_GeomFromText(%s, 4326)) ASC
        LIMIT 1
    """
    wkt = f"POINT({lat} {lon})"
    cursor.execute(query, (wkt, ))
    row = typing.cast(tuple[str | None, str | None, str | None] | None,
                      cursor.fetchone())
    if row:
        name, admin_name, country_name = row
        parts = [p for p in [name, admin_name, country_name] if p]
        return ", ".join(parts)
    return "Unknown Location"


def _extract_scores(cursor: mysql.connector.cursor.MySQLCursor,
                    game_id: int) -> list[tuple[str, int]]:
    """Extracts scores strictly constrained to the game."""
    score_query = """
        SELECT u.username, SUM(v.score_awarded) as total_points
        FROM visits v
        JOIN users u ON v.user_id = u.id
        JOIN dashpoints d ON v.dashpoint_id = d.id
        WHERE d.game_id = %s
        GROUP BY u.username
        ORDER BY total_points DESC, u.username ASC
    """
    cursor.execute(score_query, (game_id, ))
    rows = cursor.fetchall()
    return [(str(r[0]),
             int(typing.cast(typing.Any, r[1])) if r[1] is not None else 0)
            for r in rows]


def parse_photos_json(photos_json: str | None) -> list[dict[str, str]]:
    """Parses the photos JSON string into a list of photo dictionaries."""
    photos: list[dict[str, str]] = []
    if photos_json:
        try:
            photos_data = json.loads(photos_json)
            for item in photos_data:
                if isinstance(item,
                              dict) and 'url' in item and 'thumb_url' in item:
                    photo_dict = {
                        'thumb_url': item['thumb_url'],
                        'url': item['url']
                    }
                    if 'caption' in item and isinstance(item['caption'], str):
                        photo_dict['caption'] = item['caption']
                    photos.append(photo_dict)
        except json.JSONDecodeError:
            pass
    return photos


def _extract_logs(cursor: mysql.connector.cursor.MySQLCursor,
                  game_id: int) -> list[LogEntry]:
    """Extracts all approved logs for the game."""
    logs_query = """
        SELECT v.dashpoint_id, u.username, ST_Latitude(d.location) as dp_lat,
               ST_Longitude(d.location) as dp_lon, v.notes, v.photos
        FROM visits v
        JOIN users u ON v.user_id = u.id
        JOIN dashpoints d ON v.dashpoint_id = d.id
        WHERE d.game_id = %s AND v.status = 'approved'
        ORDER BY v.reported_time ASC
    """
    cursor.execute(logs_query, (game_id, ))
    raw_logs = typing.cast(
        list[tuple[str, str, float, float, str | None, str | None]],
        cursor.fetchall())

    formatted_logs: list[LogEntry] = []
    for dp_id, username, dp_lat, dp_lon, notes, photos_json in raw_logs:
        city = get_nearest_city(cursor, dp_lat, dp_lon)
        photos = parse_photos_json(photos_json)
        formatted_logs.append({
            'dp_id': dp_id,
            'username': username,
            'city': city,
            'photos': photos,
            'notes': notes
        })

    return formatted_logs


def extract_logs_and_scores(
        cursor: mysql.connector.cursor.MySQLCursor,
        game_id: int) -> tuple[str, list[tuple[str, int]], list[LogEntry]]:
    """Extracts the game title, scores, and all approved logs."""
    cursor.execute("SELECT title FROM games WHERE id = %s", (game_id, ))
    row = typing.cast(tuple[str] | None, cursor.fetchone())
    game_title = row[0] if row else f"Game {game_id}"

    scores = _extract_scores(cursor, game_id)
    formatted_logs = _extract_logs(cursor, game_id)
    return game_title, scores, formatted_logs


def load_system_instructions(instructions_path: str) -> str:
    """Loads system instructions from a text file."""
    with open(instructions_path, 'r', encoding='utf-8') as f:
        return f.read().strip()


def load_chat_history(examples_dir: str) -> list[InteractionStep]:
    """Loads few-shot examples into Step dictionaries for Interactions API."""
    steps: list[InteractionStep] = []
    if not os.path.isdir(examples_dir):
        return steps

    example_prefixes: list[str] = []
    for filename in os.listdir(examples_dir):
        if filename.endswith('_input.txt'):
            example_prefixes.append(filename.replace('_input.txt', ''))

    example_prefixes.sort()

    for prefix in example_prefixes:
        in_path = os.path.join(examples_dir, f'{prefix}_input.txt')
        out_path = os.path.join(examples_dir, f'{prefix}_output.html')
        if os.path.exists(in_path) and os.path.exists(out_path):
            with open(in_path, 'r', encoding='utf-8') as f:
                in_text = f.read().strip()
            with open(out_path, 'r', encoding='utf-8') as f:
                out_text = f.read().strip()
            steps.append({
                "type": "user_input",
                "content": [{
                    "type": "text",
                    "text": in_text
                }]
            })
            steps.append({
                "type": "model_output",
                "content": [{
                    "type": "text",
                    "text": out_text
                }]
            })
    return steps


def _append_photo_parts(parts: list[ContentItem], photos: list[dict[str, str]],
                        upload_context: UploadContext) -> None:
    """Appends photo text and uploaded AI files to the prompt parts list."""
    if not photos:
        parts.append({"type": "text", "text": "Photos: None\n\n"})
        return

    client = upload_context["client"]
    parts.append({"type": "text", "text": "Photos:\n"})
    for photo in photos:
        full_url = photo['url']
        thumb_url = photo['thumb_url']
        caption = photo.get('caption')
        if caption:
            parts.append({
                "type":
                "text",
                "text": (f"Thumb: {thumb_url} | Full: {full_url}\n"
                         f"Caption: {caption}\n"
                         "Image Content:\n")
            })
        else:
            parts.append({
                "type":
                "text",
                "text": (f"Thumb: {thumb_url} | Full: {full_url}\n"
                         "Image Content:\n")
            })

        local_path = download_file_to_temp(full_url)
        if local_path:
            upload_context["local_temp_files"].append(local_path)
            try:
                uploaded_file = client.files.upload(file=local_path)
                upload_context["uploaded_ai_files"].append(uploaded_file)
                parts.append({
                    "type":
                    "image",
                    "uri":
                    uploaded_file.uri or "",
                    "mime_type":
                    uploaded_file.mime_type or "image/jpeg"
                })
                parts.append({"type": "text", "text": "\n"})
            except (google.genai.errors.APIError, OSError, ValueError) as err:
                LOGGER.warning("Failed to upload image %s to AI Studio: %s",
                               full_url, err)
                parts.append({
                    "type": "text",
                    "text": "(Image could not be processed)\n"
                })
        else:
            parts.append({
                "type": "text",
                "text": "(Image could not be downloaded)\n"
            })
    parts.append({"type": "text", "text": "\n"})


def _format_log_entry(log: LogEntry,
                      upload_context: UploadContext) -> list[ContentItem]:
    """Formats a single player log entry list of prompt parts."""
    dp_id = log['dp_id']
    username = log['username']
    city = log['city']
    notes = log['notes'] or ''

    entry_parts: list[ContentItem] = []
    log_header = ("---------------------\n"
                  f"Log: {dp_id}.txt\n"
                  "---------------------\n"
                  f"Player: {username}\n\n"
                  f"{dp_id} is near {city}.\n\n")
    entry_parts.append({"type": "text", "text": log_header})
    _append_photo_parts(entry_parts, log['photos'], upload_context)
    entry_parts.append({"type": "text", "text": f"{notes}\n\n"})
    return entry_parts


def construct_new_data(game_title: str, scores: list[tuple[str, int]],
                       formatted_logs: list[LogEntry],
                       upload_context: UploadContext) -> list[ContentItem]:
    """Constructs the final input prompt parts with game title, scores, and logs."""
    if not scores:
        score_text = "No players scored in this game."
    else:
        max_score = scores[0][1]
        winners = [s for s in scores if s[1] == max_score]
        other_players = [s for s in scores if s[1] < max_score]

        if len(winners) > 1:
            winner_names = ", ".join(w[0] for w in winners)
            score_text = f"Winners (tied): {winner_names} with {max_score} points.\n\n"
        else:
            score_text = f"Winner: {winners[0][0]} with {max_score} points.\n\n"

        if other_players:
            score_text += "Other Players:\n"
            for user, points in other_players:
                score_text += f"- {user}: {points} points\n"

    parts: list[ContentItem] = []
    initial_text = ("[NEW INPUT DATA SET]\n\n"
                    f"--- GAME TITLE ---\n{game_title}\n\n"
                    f"--- SCORE RANKINGS ---\n{score_text}\n\n"
                    "--- PLAYER LOGS ---\n")
    parts.append({"type": "text", "text": initial_text})

    for log in formatted_logs:
        parts.extend(_format_log_entry(log, upload_context))

    return parts


def _is_real_int(value: typing.Any) -> typing.TypeGuard[int]:
    """Returns True when value is an int and not a bool."""
    return isinstance(value, int) and not isinstance(value, bool)


def _parse_optional_int(value: typing.Any) -> int | None:
    """Normalizes an optional integer token count, defaulting None to zero."""
    if value is None:
        return 0
    if _is_real_int(value):
        return value
    return None


def _extract_modality_tokens(
        items: collections.abc.Sequence[typing.Any] | None) -> dict[str, int]:
    """Extracts per-modality token counts from SDK modality usage entries."""
    if not items or isinstance(items, (str, bytes)):
        return {}
    if not isinstance(items, collections.abc.Sequence):
        return {}
    counts: dict[str, int] = {}
    for item in items:
        modality = getattr(item, "modality", None)
        tokens = getattr(item, "tokens", None)
        if isinstance(modality, str) and modality and _is_real_int(tokens):
            counts[modality] = tokens
    return counts


def log_usage_metrics(interaction: object, context: UsageLogContext) -> None:
    """Logs structured token usage and cache-hit metrics for Cloud Logging.

    Emits both a human-readable summary and `json_fields` for Cloud Logging
    `jsonPayload` queries. Silently returns when `usage` metadata is absent or
    unpopulated (for example, in unconfigured unit-test mocks).
    """
    usage = getattr(interaction, "usage", None)
    if usage is None:
        return

    total_input_tokens = getattr(usage, "total_input_tokens", None)
    if not _is_real_int(total_input_tokens):
        return

    cached_tokens = _parse_optional_int(
        getattr(usage, "total_cached_tokens", None))
    output_tokens = _parse_optional_int(
        getattr(usage, "total_output_tokens", None))
    thought_tokens = _parse_optional_int(
        getattr(usage, "total_thought_tokens", None))
    if cached_tokens is None or output_tokens is None or thought_tokens is None:
        return

    uncached_input_tokens = max(total_input_tokens - cached_tokens, 0)
    cache_hit_rate_pct = round(
        (cached_tokens / total_input_tokens *
         100.0) if total_input_tokens > 0 else 0.0,
        2,
    )

    json_fields: dict[str, typing.Any] = {
        "event": "gemini_usage",
        "operation": context["operation"],
        "model": context["model"],
        "thinking_level": context["thinking_level"],
        "cache_writes_enabled": context["cache_writes_enabled"],
        "total_input_tokens": total_input_tokens,
        "total_cached_tokens": cached_tokens,
        "uncached_input_tokens": uncached_input_tokens,
        "cache_hit_rate_pct": cache_hit_rate_pct,
        "total_output_tokens": output_tokens,
        "total_thought_tokens": thought_tokens,
    }

    total_tokens = getattr(usage, "total_tokens", None)
    if _is_real_int(total_tokens):
        json_fields["total_tokens"] = total_tokens

    input_by_modality = _extract_modality_tokens(
        getattr(usage, "input_tokens_by_modality", None))
    if input_by_modality:
        json_fields["input_tokens_by_modality"] = input_by_modality

    cached_by_modality = _extract_modality_tokens(
        getattr(usage, "cached_tokens_by_modality", None))
    if cached_by_modality:
        json_fields["cached_tokens_by_modality"] = cached_by_modality

    LOGGER.info(
        "Gemini usage (%s): model=%s thinking=%s cache_writes=%s input=%d "
        "cached=%d uncached=%d hit_rate=%.1f%% output=%d thought=%d",
        context["operation"],
        context["model"],
        context["thinking_level"],
        "enabled" if context["cache_writes_enabled"] else "off",
        total_input_tokens,
        cached_tokens,
        uncached_input_tokens,
        cache_hit_rate_pct,
        output_tokens,
        thought_tokens,
        extra={"json_fields": json_fields},
    )


def generate_summary(client: google.genai.Client,
                     ai_config: dict[str, str | None],
                     prompt_sources: PromptSources,
                     prompt: list[ContentItem],
                     *,
                     enable_cache_writes: bool = False) -> str:
    """Generates an HTML game summary via the Gemini Interactions API.

    Args:
        client: Initialized `google.genai.Client`.
        ai_config: Config dict from `configure_environment()`.
        prompt_sources: Paths to system instructions and few-shot examples.
        prompt: Multimodal prompt parts for the target game.
        enable_cache_writes: Whether to allow implicit cache writes for this
            request. Defaults to `False` (`cache_control={"mode": "off"}`) to
            avoid cache-write surcharges on single-shot runs.

    Returns:
        Generated HTML summary fragment.

    Raises:
        ValueError: If `model_name` is missing in `ai_config`.
        TypeError: If the interaction response lacks `output_text`.
    """
    model_name = ai_config.get('model_name')
    if not model_name:
        raise ValueError("model_name must be defined in ai_config")
    sys_inst = load_system_instructions(prompt_sources["instructions_path"])
    steps: list[InteractionStep] = load_chat_history(
        prompt_sources["examples_dir"])
    steps.append({"type": "user_input", "content": prompt})

    thinking_level = (ai_config.get('thinking_level') or 'high').lower()

    if enable_cache_writes:
        interaction = client.interactions.create(
            model=model_name,
            system_instruction=sys_inst,
            input=steps,
            generation_config={"thinking_level": thinking_level})
    else:
        interaction = client.interactions.create(
            model=model_name,
            system_instruction=sys_inst,
            input=steps,
            generation_config={"thinking_level": thinking_level},
            cache_control={"mode": "off"})

    log_usage_metrics(
        interaction,
        {
            "operation": "generate_summary",
            "model": model_name,
            "thinking_level": thinking_level,
            "cache_writes_enabled": enable_cache_writes,
        },
    )

    output_text = getattr(interaction, "output_text", None)
    if output_text is not None:
        return str(output_text)
    raise TypeError("Expected interaction response with output_text attribute")


def write_summary_files(output_dir: str, game_id: int,
                        prompt: list[ContentItem], summary_html: str) -> None:
    """Writes the generated summary and input prompt to files."""
    in_path = os.path.join(output_dir, f"game_{game_id}_input.txt")
    out_path = os.path.join(output_dir, f"game_{game_id}_output.html")

    with open(in_path, 'w', encoding='utf-8') as f:
        text_prompt = ""
        for p in prompt:
            if p["type"] == "text":
                text_prompt += p["text"]
            elif p["type"] == "image":
                text_prompt += "[IMAGE DATA DETACHED]\n"
        f.write(text_prompt)

    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(summary_html)

    LOGGER.info("Summary generated successfully.")
    LOGGER.info("Input file: %s", in_path)
    LOGGER.info("Output file: %s", out_path)


def get_game_data(
        config_path: str,
        game_id: int) -> tuple[str, list[tuple[str, int]], list[LogEntry]]:
    """Extracts game title, scores, and formatted logs from the database."""
    with backend.scripts.db_utils.db_session(config_path) as (_conn, cursor):
        return extract_logs_and_scores(cursor, game_id)


def cleanup_upload_context(upload_context: UploadContext) -> None:
    """Deletes all local temporary files and uploaded remote GenAI files."""
    for local_file in upload_context["local_temp_files"]:
        try:
            if os.path.exists(local_file):
                os.unlink(local_file)
        except OSError as e:
            LOGGER.warning("Failed to delete local temp file %s: %s",
                           local_file, e)

    client = upload_context["client"]
    for uploaded_file in upload_context["uploaded_ai_files"]:
        try:
            if uploaded_file.name:
                client.files.delete(name=uploaded_file.name)
        except (google.genai.errors.APIError, OSError, ValueError) as e:
            LOGGER.warning("Failed to delete remote AI Studio file %s: %s",
                           uploaded_file.name, e)


def run_summary_generation(args: argparse.Namespace, config_path: str,
                           instructions_path: str, examples_dir: str) -> None:
    """Orchestrates the data extraction, AI upload, and generation process."""
    ai_config = configure_environment(config_path)
    game_data = get_game_data(config_path, args.game_id)

    client = get_gemini_client(ai_config)

    upload_context: UploadContext = {
        "client": client,
        "local_temp_files": [],
        "uploaded_ai_files": []
    }

    try:
        prompt = construct_new_data(game_data[0], game_data[1], game_data[2],
                                    upload_context)
        summary_html = generate_summary(
            client,
            ai_config,
            {
                "instructions_path": instructions_path,
                "examples_dir": examples_dir,
            },
            prompt,
        )
        write_summary_files(args.output_dir, args.game_id, prompt,
                            summary_html)
    finally:
        cleanup_upload_context(upload_context)


def main() -> None:
    """Main execution point for the summary script."""
    parser = argparse.ArgumentParser(
        description="Geodashing Game Summary Generator")
    parser.add_argument('--game_id',
                        type=int,
                        required=True,
                        help="ID of the game to summarize.")
    parser.add_argument('--output_dir',
                        type=str,
                        required=True,
                        help="Directory to save the input and output files.")
    args = parser.parse_args()

    current_dir = os.path.dirname(os.path.abspath(__file__))
    config_path = os.path.join(current_dir, '../config.ini')
    instructions_path = os.path.join(
        current_dir, '../../data/summary_system_instructions.txt')
    examples_dir = os.path.join(current_dir, '../../data/summary_examples/')

    with backend.scripts.logging_utils.script_logging("generate_summary",
                                                      config_path):
        try:
            if not os.path.isdir(args.output_dir):
                LOGGER.error("Output directory not found: %s", args.output_dir)
                sys.exit(1)

            run_summary_generation(args, config_path, instructions_path,
                                   examples_dir)
        except (FileNotFoundError, ValueError, RuntimeError, OSError,
                TypeError, google.genai.errors.APIError,
                mysql.connector.Error) as specific_err:
            LOGGER.error("Configuration or Execution Error: %s", specific_err)
            sys.exit(1)


if __name__ == "__main__":
    main()
