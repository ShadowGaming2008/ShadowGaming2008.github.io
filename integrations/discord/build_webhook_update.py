"""Prepare a webhook bridge update from the current bot file or repository ZIP."""

import argparse
import ast
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

HERE = Path(__file__).resolve().parent
TEMPLATES = HERE / "templates" if (HERE / "templates").is_dir() else HERE
METHODS = ("_send_chatloop", "_sync_discord", "_reply_for", "_media_for", "_write_chatloop",
           "_webhook_for", "_names_for", "_send_webhook_card")
OLD_TEXT_NAMES = {"mention_links", "discord_ping_ids", "discord_message_content", "discord_reply_data",
                  "reply_summary", "split_text", "display_name", "chatloop_posts", "chatloop_cards",
                  "discord_posts", "after_cursor", "CHAT_MENTION", "DISCORD_MENTION"}
TEXT_IMPORT = """from chatloop_bridge_text import (
    after_cursor, chatloop_cards, CHAT_MENTION, discord_message_content,
    discord_posts, discord_reply_data, https_url, webhook_profile,
)
from chatloop_bridge_media import (
    IMAGES_PER_HOUR, MAX_SOURCE_BYTES, decode_chatloop_image, discord_gif_link,
    is_media_attachment, prepare_discord_image,
)
"""


def bridge_class(tree):
    matches = [node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "ChatLoopBridge"]
    if len(matches) != 1:
        raise ValueError("Expected one ChatLoopBridge class.")
    return matches[0]


def methods(cls):
    return {node.name: node for node in cls.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}


def segment(lines, node):
    return "".join(lines[node.lineno - 1:node.end_lineno])


def assigned_name(node):
    if not isinstance(node, (ast.Assign, ast.AnnAssign)):
        return None
    target = node.targets[0] if isinstance(node, ast.Assign) else node.target
    if isinstance(target, ast.Name):
        return target.id
    if isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == "self":
        return target.attr
    return None


def update_bridge(source, template):
    """Replace message-handling methods while retaining the bot's other code."""
    source, template = source.replace("\r\n", "\n"), template.replace("\r\n", "\n")
    tree, template_tree = ast.parse(source), ast.parse(template)
    cls, feature_cls = bridge_class(tree), bridge_class(template_tree)
    old, new = methods(cls), methods(feature_cls)
    if any(name not in old for name in ("__init__", "_send_chatloop", "_sync_discord", "_write_chatloop")):
        raise ValueError("This bridge version is unfamiliar. No update was made.")
    lines, feature_lines = source.splitlines(keepends=True), template.splitlines(keepends=True)
    edits = []
    init = old["__init__"]
    init_lines = lines[init.lineno - 1:init.end_lineno]
    reset = {"mention_links", "_inbox_warning", "public_site", "_webhook", "_member_names", "_names_until"}
    for node in reversed(init.body):
        if assigned_name(node) in reset:
            start, end = node.lineno - init.lineno, node.end_lineno - init.lineno + 1
            init_lines[start:end] = []
    init_text = "".join(init_lines)
    if not init_text.endswith("\n"):
        init_text += "\n"
    if not any(assigned_name(node) == "_media_times" for node in init.body):
        init_text += "        self._media_times = deque()\n"
    init_text += ("        self.public_site = os.environ.get(\"CHATLOOP_PUBLIC_SITE_URL\", \"\").strip()\n"
                  "        self._webhook = None\n        self._member_names = {}\n        self._names_until = 0\n")
    edits.append((init.lineno - 1, init.end_lineno, init_text))
    additions = []
    for name in METHODS:
        replacement = segment(feature_lines, new[name])
        if name in old:
            edits.append((old[name].lineno - 1, old[name].end_lineno, replacement))
        else:
            additions.append(replacement)
    if additions:
        edits.append((cls.end_lineno, cls.end_lineno, "\n" + "\n".join(additions)))
    if "_publish_linked_mentions" in old:
        node = old["_publish_linked_mentions"]
        edits.append((node.lineno - 1, node.end_lineno, ""))
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and node.module in ("chatloop_bridge_text", "chatloop_bridge_media"):
            edits.append((node.lineno - 1, node.end_lineno, ""))
        elif ((isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in OLD_TEXT_NAMES)
              or assigned_name(node) in OLD_TEXT_NAMES):
            edits.append((node.lineno - 1, node.end_lineno, ""))
    for start, end, replacement in sorted(edits, reverse=True):
        lines[start:end] = [replacement]
    # Imports at the end also support older single-file bridge installations.
    result = ("".join(lines).rstrip() + "\n\nfrom collections import deque\nfrom io import BytesIO\n"
              "import os\nimport time\n" + TEXT_IMPORT)
    if any(word in result for word in ("CHATLOOP_DISCORD_MENTIONS", "self.mention_links",
                                       "_publish_linked_mentions", "_inbox_warning", "discord_ping_ids")):
        raise ValueError("Unrecognized linked-mention code remains. No update was made.")
    compile(result, "chatloop_bridge.py", "exec")
    return result


def read_bridge(path):
    if path.suffix.lower() != ".zip":
        return path.read_text(encoding="utf-8-sig")
    with ZipFile(path) as archive:
        matches = [name for name in archive.namelist() if name.rsplit("/", 1)[-1] == "chatloop_bridge.py"]
        if len(matches) != 1:
            raise ValueError("The ZIP must contain exactly one chatloop_bridge.py.")
        return archive.read(matches[0]).decode("utf-8-sig")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Current bot repository ZIP or chatloop_bridge.py")
    parser.add_argument("--output", type=Path, required=True, help="New update ZIP")
    args = parser.parse_args()
    try:
        source = read_bridge(args.source)
        result = update_bridge(source, (TEMPLATES / "chatloop_bridge.py").read_text(encoding="utf-8-sig"))
        with ZipFile(args.output, "x", ZIP_DEFLATED) as archive:
            archive.writestr("chatloop_bridge.py", result)
            for name in ("chatloop_bridge_text.py", "chatloop_bridge_media.py"):
                archive.write(TEMPLATES / name, name)
    except (OSError, ValueError, SyntaxError) as error:
        parser.exit(1, "Update not built. " + str(error) + "\n")
    print("Created " + str(args.output))


if __name__ == "__main__":
    main()
