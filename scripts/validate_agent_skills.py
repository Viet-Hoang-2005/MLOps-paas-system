"""Validate repository-local agent routing, skill metadata and inline Markdown links."""

import re
import sys
from pathlib import Path
from urllib.parse import unquote

import yaml

ROOT = Path(__file__).resolve().parents[1]
LINK = re.compile(r"\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+\"[^\"]*\")?\s*\)")
PERSONAL = re.compile(r"(?i)(?:\b[a-z]:[\\/]|/(?:home|Users)/[^/\s]+/)")
NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


def validate(root: Path) -> list[str]:
    root = root.resolve()
    skills = root / ".agents" / "skills"
    index = root / "AGENTS.md"
    errors = []
    names = set()
    graph = {}

    def error(file, message, line=1):
        errors.append(f"{file.relative_to(root)}:{line}: {message}")

    def read(file):
        try:
            text = file.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError) as exc:
            error(file, f"cannot read file ({type(exc).__name__})")
            return ""
        for number, line in enumerate(text.splitlines(), 1):
            if PERSONAL.search(line):
                error(file, "machine-specific absolute path", number)
        return text

    def mapping(file, text, offset=0):
        try:
            value = yaml.safe_load(text)
        except yaml.YAMLError as exc:
            mark = getattr(exc, "problem_mark", None)
            error(file, "invalid YAML", offset + (mark.line if mark else 0) + 1)
            return {}
        if not isinstance(value, dict):
            error(file, "expected a YAML mapping", offset + 1)
            return {}
        return value

    def links(file, text):
        graph[file] = set()
        fence = None
        for number, line in enumerate(text.splitlines(), 1):
            marker = line.lstrip()[:3]
            if marker in ("~~~", "```"):
                if marker == fence:
                    fence = None
                elif not fence:
                    fence = marker
                continue
            if fence:
                continue
            for match in LINK.finditer(line):
                url = match.group(1) or match.group(2)
                if url.startswith(("https://", "http://", "mailto:", "#")):
                    continue
                target = unquote(re.split("[?#]", url)[0])
                current = file.parent
                if (
                    not target
                    or target.startswith("/")
                    or "\\" in target
                    or ":" in target
                ):
                    error(file, f"expected relative link: {url}", number)
                    continue
                for part in Path(target).parts:
                    if part == ".." and current != root:
                        current = current.parent
                    elif current.is_dir() and part in {
                        p.name for p in current.iterdir()
                    }:
                        current = current / part
                        if not current.resolve().is_relative_to(root):
                            error(file, f"link leaves repository: {url}", number)
                            break
                    else:
                        error(file, f"missing or case-mismatched link: {url}", number)
                        break
                else:
                    graph[file].add(current)

    links(index, read(index))
    folders = (
        sorted(p for p in skills.iterdir() if p.is_dir()) if skills.is_dir() else []
    )
    if not folders:
        error(skills, "no skills found")
    for folder in folders:
        entry = folder / "SKILL.md"
        if entry not in graph[index]:
            error(index, f"unregistered skill: {folder.name}")
        text = read(entry)
        header = re.match(r"^---\n(.*?)\n---[ \t]*\n", text, re.DOTALL)
        if not header or not text[header.end() :].strip():
            error(entry, "expected YAML frontmatter and instructions")
        meta = mapping(entry, header[1], 1) if header else {}
        name = meta.get("name")
        if not isinstance(name, str) or not NAME.fullmatch(name) or len(name) > 64:
            error(entry, "invalid skill name", 2)
        else:
            if name != folder.name:
                error(entry, "name differs from directory", 2)
            if name in names:
                error(entry, f"duplicate name: {name}", 2)
            names.add(name)
        description = meta.get("description")
        if (
            not isinstance(description, str)
            or not description.strip()
            or len(description) > 1024
        ):
            error(entry, "invalid description", 2)

        ui = folder / "agents" / "openai.yaml"
        interface = mapping(ui, read(ui)).get("interface")
        if not isinstance(interface, dict):
            error(ui, "missing interface mapping")
            interface = {}
        for key in ("display_name", "short_description", "default_prompt"):
            value = interface.get(key)
            if not isinstance(value, str) or not value.strip():
                error(ui, f"missing interface.{key}")
            elif key == "short_description" and not 25 <= len(value) <= 64:
                error(ui, "short_description must have 25-64 characters")
            elif key == "default_prompt" and f"${folder.name}" not in re.findall(
                r"\$[\w-]+", value
            ):
                error(ui, f"default_prompt must mention ${folder.name}")
        links(entry, text)
        for doc in sorted(folder.rglob("*.md")):
            if doc != entry:
                links(doc, read(doc))

    reachable = set()
    pending = [index]
    while pending:
        file = pending.pop()
        if file not in reachable:
            reachable.add(file)
            pending.extend(graph.get(file, ()))
    for doc in sorted(skills.glob("*/references/**/*.md")):
        if doc not in reachable:
            error(doc, "unreachable reference")
    return errors


if __name__ == "__main__":
    problems = validate(ROOT)
    if problems:
        print("\n".join(problems), file=sys.stderr)
        sys.exit(1)
    print("Agent skills, routing and references verified.")
