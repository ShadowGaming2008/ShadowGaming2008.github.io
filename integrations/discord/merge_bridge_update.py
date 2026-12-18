"""Build a ChatLoop update from an existing bot ZIP without replacing its connection code."""

import argparse
import ast
import hashlib
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile

HERE = Path(__file__).resolve().parent
BASE_FORMATTER = "f12b26d9a4f014cc21ad53aa3134bdb8b2d0707d5fc8479ceb56404960025332"
FEATURE_METHODS = ("_send_chatloop", "_sync_discord", "_reply_for", "_media_for")
IMPORTS = """from collections import deque
from io import BytesIO
from chatloop_bridge_text import (
    after_cursor, chatloop_cards, CHAT_MENTION, discord_message_content,
    discord_posts, discord_reply_data, mention_links,
)
from chatloop_bridge_media import (
    IMAGES_PER_HOUR, MAX_SOURCE_BYTES, decode_chatloop_image, discord_gif_link,
    is_media_attachment, prepare_discord_image,
)
"""
PUBLISH = """
    def _publish_linked_mentions(self, message, mentioned, posts):
        if not self.database_url or not mentioned:
            return
        try:
            from firebase_admin import db as realtime_db
            options = {"url": self.database_url}
            if self._chatloop_app is not None:
                options["app"] = self._chatloop_app
            preview = CHAT_MENTION.sub("@member", posts[0])[:140]
            for uid in mentioned:
                realtime_db.reference("inbox/" + uid + "/discord_" + str(message.id), **options).set({
                    "k": "s_" + self.server_id + "_" + self.channel_id,
                    "n": "Discord bridge", "from": self.bridge_uid,
                    "fromName": message.author.display_name, "text": preview,
                    "t": int(time.time() * 1000),
                })
        except Exception:
            if not self._inbox_warning:
                log.warning("ChatLoop mention inbox entries could not be updated.")
                self._inbox_warning = True
"""


def bridge_class(source):
    tree = ast.parse(source)
    classes = [n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "ChatLoopBridge"]
    if len(classes) != 1:
        raise ValueError("Expected one ChatLoopBridge class.")
    return tree, classes[0]


def methods(cls):
    return {n.name: n for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}


def segment(lines, node):
    return "".join(lines[node.lineno - 1:node.end_lineno])


def merge_bridge(original, template):
    original = original.replace("\r\n", "\n")
    template = template.replace("\r\n", "\n")
    tree, cls = bridge_class(original)
    _, feature_cls = bridge_class(template)
    old, new = methods(cls), methods(feature_cls)
    required = ("__init__", "_send_chatloop", "_sync_discord", "_write_chatloop")
    additions = ("_reply_for", "_media_for", "_publish_linked_mentions")
    if any(n not in old for n in required) or any(n in old for n in additions):
        raise ValueError("The bot bridge does not match the expected version. No update was made.")
    imports = [n for n in tree.body if isinstance(n, ast.ImportFrom) and n.module == "chatloop_bridge_text"]
    if len(imports) != 1:
        raise ValueError("The bridge formatter import was not found.")
    lines = original.splitlines(keepends=True)
    feature_lines = template.splitlines(keepends=True)
    edits = [(imports[0].lineno - 1, imports[0].end_lineno, IMPORTS)]
    init = old["__init__"]
    edits.append((init.end_lineno, init.end_lineno,
                  "        self.mention_links = mention_links(os.environ.get(\"CHATLOOP_DISCORD_MENTIONS\", \"\"))\n"
                  "        self._media_times = deque()\n        self._inbox_warning = False\n"))
    for name in ("_send_chatloop", "_sync_discord"):
        edits.append((old[name].lineno - 1, old[name].end_lineno, segment(feature_lines, new[name])))
    write, feature_write = old["_write_chatloop"], new["_write_chatloop"]
    old_tries = [n for n in write.body if isinstance(n, ast.Try)]
    new_tries = [n for n in feature_write.body if isinstance(n, ast.Try)]
    if len(old_tries) != 1 or len(new_tries) != 1:
        raise ValueError("The message writer does not match the expected version.")
    old_try, new_try = old_tries[0], new_tries[0]
    if "batch.commit" not in ast.unparse(old_try):
        raise ValueError("The message commit was not found.")
    prefix = "".join(feature_lines[feature_write.lineno - 1:new_try.lineno - 1])
    middle = "".join(lines[old_try.lineno - 1:old_try.end_lineno])
    tail = "".join(lines[old_try.end_lineno:write.end_lineno])
    replacement = prefix + middle + "        self._publish_linked_mentions(message, mentioned, posts)\n" + tail
    replacement += "\n" + "\n".join(segment(feature_lines, new[n]).rstrip() for n in ("_reply_for", "_media_for")) + "\n" + PUBLISH
    edits.append((write.lineno - 1, write.end_lineno, replacement))
    for start, end, value in sorted(edits, reverse=True):
        lines[start:end] = [value]
    result = "".join(lines)
    compile(result, "chatloop_bridge.py", "exec")
    return result


def read_source(path):
    if path.suffix.lower() == ".zip":
        with ZipFile(path) as archive:
            def member(name):
                matches = [n for n in archive.namelist() if n.rsplit("/", 1)[-1] == name]
                if len(matches) != 1:
                    raise ValueError("Expected one " + name + " in the bot ZIP.")
                return archive.read(matches[0]).decode("utf-8-sig")
            bridge, formatter = member("chatloop_bridge.py"), member("chatloop_bridge_text.py")
            fingerprint = hashlib.sha256(formatter.replace("\r\n", "\n").encode()).hexdigest()
            if fingerprint != BASE_FORMATTER:
                raise ValueError("The bot formatter differs from the expected version. Ask for a manual merge.")
            requirements = member("requirements.txt")
            if not re.search(r"(?im)^\s*pillow(?:[<>=!~;\[\s]|$)", requirements):
                requirements = requirements.rstrip() + "\nPillow>=10\n"
            return bridge, requirements
    return path.read_text(encoding="utf-8-sig"), None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Original bot ZIP or chatloop_bridge.py")
    parser.add_argument("--output", type=Path, required=True, help="New update ZIP")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("The output already exists. Choose a new filename.")
    template = HERE / "bridge_feature_methods.py"
    if not template.exists():
        template = HERE / "chatloop_bridge.py"
    try:
        source, requirements = read_source(args.source)
        result = merge_bridge(source, template.read_text(encoding="utf-8"))
        with ZipFile(args.output, "x", ZIP_DEFLATED) as archive:
            archive.writestr("chatloop_bridge.py", result)
            for name in ("chatloop_bridge_text.py", "chatloop_bridge_media.py"):
                archive.write(HERE / name, name)
            if requirements is not None:
                archive.writestr("requirements.txt", requirements)
    except (OSError, ValueError, SyntaxError) as error:
        parser.exit(1, "Update not built: " + str(error) + "\n")
    print("Created " + str(args.output))


if __name__ == "__main__":
    main()
