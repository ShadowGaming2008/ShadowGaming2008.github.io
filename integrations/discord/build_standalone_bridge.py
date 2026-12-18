"""Build a single-file ChatLoop bridge from an existing bot bridge."""

import argparse
import ast
from pathlib import Path

from merge_bridge_update import merge_bridge

HERE = Path(__file__).resolve().parent


def top_level_names(tree):
    names = set()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            names.update(t.id for t in targets if isinstance(t, ast.Name))
    return names


def build_standalone(original):
    merged = merge_bridge(original, (HERE / "chatloop_bridge.py").read_text(encoding="utf-8"))
    tree = ast.parse(merged)
    lines = merged.splitlines(keepends=True)
    imports = [n for n in tree.body if isinstance(n, ast.ImportFrom)
               and n.module in ("chatloop_bridge_text", "chatloop_bridge_media")]
    if len(imports) != 2:
        raise ValueError("Expected both bridge helper imports.")
    cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "ChatLoopBridge")
    load = next(n for n in cls.body if isinstance(n, ast.AsyncFunctionDef) and n.name == "cog_load")
    edits = [(n.lineno - 1, n.end_lineno, "") for n in imports]
    edits.append((load.end_lineno, load.end_lineno, '        print("ChatLoop embed bridge v2 loaded.", flush=True)\n'))
    for start, end, value in sorted(edits, reverse=True):
        lines[start:end] = [value]
    merged = "".join(lines)
    names = top_level_names(ast.parse(merged))
    helpers = []
    for filename in ("chatloop_bridge_text.py", "chatloop_bridge_media.py"):
        source = (HERE / filename).read_text(encoding="utf-8")
        helper_names = top_level_names(ast.parse(source))
        if names & helper_names:
            raise ValueError("Bridge helper names overlap with the bot's existing code.")
        names.update(helper_names)
        helpers.append(source)
    result = merged.rstrip() + "\n\n# ChatLoop message and media helpers\n\n" + "\n\n".join(helpers) + "\n"
    compile(result, "chatloop_bridge.py", "exec")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Existing chatloop_bridge.py")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = build_standalone(args.source.read_text(encoding="utf-8-sig"))
        with args.output.open("x", encoding="utf-8", newline="\n") as output:
            output.write(result)
    except (OSError, ValueError, SyntaxError, StopIteration) as error:
        parser.exit(1, "Could not build bridge. " + str(error) + "\n")
    print("Created " + str(args.output))


if __name__ == "__main__":
    main()
