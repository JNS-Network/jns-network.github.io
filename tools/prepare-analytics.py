#!/usr/bin/env python3
"""Inject the existing first-party analytics loader into public entry pages.

Run on a staging copy (or explicitly on a worktree). Never commits or deploys.
The sandboxed iframe implementation files are deliberately excluded.
"""
import argparse
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import posixpath
import re
from urllib.parse import urlsplit


class Tags(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.scripts = []
        self.heads = []
        self.links = []
        self.line_offsets = [0]
        for match in re.finditer("\n", source):
            self.line_offsets.append(match.end())
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script":
            self.scripts.append(attrs)
        elif tag == "a" and "href" in attrs:
            self.links.append(attrs["href"])

    def handle_endtag(self, tag):
        if tag == "head":
            line, col = self.getpos()
            self.heads.append(self.line_offsets[line - 1] + col)


def local_target(page, src):
    try:
        url = urlsplit(src)
    except ValueError:
        return None
    if url.scheme or url.netloc or not url.path:
        return None
    base = str(PurePosixPath(page).parent)
    return posixpath.normpath(url.path.lstrip("/") if url.path.startswith("/")
                              else posixpath.join(base, url.path))


def inspect(page, html):
    tags = Tags(html)
    local = [a for a in tags.scripts if local_target(page, a.get("src") or "") == "script.js"]
    foreign = [
        a for a in tags.scripts
        if "googletagmanager.com/" in (a.get("src") or "")
        or "google-analytics.com/" in (a.get("src") or "")
    ]
    # Direct config in inline scripts would double count. Do not silently add a second tag.
    direct = re.search(r"""\bgtag\s*\(\s*['"]config['"]""", html)
    if foreign or direct:
        raise ValueError(f"{page}: separate Google tag; use the shared script instead")
    if len(local) > 1:
        raise ValueError(f"{page}: duplicate shared script")
    if local and ("async" in local[0] or (local[0].get("type") or "").lower() not in
                  ("", "text/javascript", "application/javascript")):
        raise ValueError(f"{page}: shared script must be a classic non-async script")
    if len(tags.heads) != 1:
        raise ValueError(f"{page}: expected exactly one closing head tag")
    return tags, local


def prepare_html(page, html):
    tags, local = inspect(page, html)
    if local:
        return html
    src = posixpath.relpath("script.js", str(PurePosixPath(page).parent))
    at = tags.heads[0]
    return html[:at] + f'  <script src="{src}" defer></script>\n' + html[at:]


def entry_pages(root):
    # Public entry pages only: top-level HTML and games/<slug>/{index,play}.html.
    # Do not descend into game engines/iframe content, which is measured by its parent.
    entries = list(root.glob("*.html"))
    games = root / "games"
    if games.is_dir():
        for folder in games.iterdir():
            if folder.is_dir() and folder.name != "shared" and re.fullmatch(r"[a-z0-9-]+", folder.name):
                for name in ("index.html", "play.html"):
                    p = folder / name
                    if p.is_file():
                        entries.append(p)
    return sorted(entries)


def check_list(root):
    index = root / "games.html"
    if not index.is_file():
        return
    for href in Tags(index.read_text(encoding="utf-8")).links:
        target = local_target("games.html", href or "")
        if target and re.fullmatch(r"games/[^/]+/play\.html", target):
            if not re.fullmatch(r"games/[a-z0-9-]+/play\.html", target):
                raise ValueError(f"Non-standard public game path: {target}")
            if not (root / target).is_file():
                raise ValueError(f"Missing listed game: {target}")


def event_warnings(root, page, html):
    if not page.endswith("/play.html"):
        return
    # Static hints only; lifecycle semantics have to be connected in game code.
    # The legacy neutron wrapper sends a fixed allowlisted event from its iframe.
    if page == "games/neutron-escape/play.html":
        iframe = root / "games/neutron-escape/game/index.html"
        html += iframe.read_text(encoding="utf-8") if iframe.is_file() else ""
    for event in ("game_start", "game_end", "game_clear"):
        if not re.search(r"""(?:trackJnsGameEvent|trackGameEvent)(?:\?\.)?\s*\(\s*['"]""" + event + r"""['"]""", html):
            print(f"WARNING {page}: add real lifecycle hook {event} if applicable")
    if "data-game-share" not in html and not re.search(
        r"""(?:trackJnsGameEvent|trackGameEvent)(?:\?\.)?\s*\(\s*['"]game_share_click['"]""", html
    ):
        print(f"WARNING {page}: add share hook if a share control exists")


def run(root, check=False):
    shared = (root / "script.js").read_text(encoding="utf-8")
    if not all(marker in shared for marker in (
        "www.googletagmanager.com/gtag/js", "window.trackJnsGameEvent", 'gtag("config", measurementId'
    )):
        raise ValueError("script.js is missing the existing JNS-Net analytics implementation")
    check_list(root)
    pages = entry_pages(root)
    if not pages:
        raise ValueError("No public HTML pages found")
    pending = []
    for file in pages:
        if file.is_symlink():
            raise ValueError(f"Symbolic link not allowed: {file}")
        page = file.relative_to(root).as_posix()
        with file.open(encoding="utf-8", newline="") as stream:
            original = stream.read()
        updated = prepare_html(page, original)
        event_warnings(root, page, updated)
        if updated != original:
            pending.append((file, updated))
    if check and pending:
        raise ValueError("Missing analytics loader: " + ", ".join(
            f.relative_to(root).as_posix() for f, _ in pending))
    for file, updated in pending:
        with file.open("w", encoding="utf-8", newline="") as stream:
            stream.write(updated)
        print("Added:", file.relative_to(root).as_posix())
    print(f"Analytics coverage: {len(pages)} entry pages, {len(pending)} inserted")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="staging directory containing script.js")
    parser.add_argument("--check", action="store_true", help="validate without writing")
    args = parser.parse_args()
    run(args.root.resolve(), args.check)
