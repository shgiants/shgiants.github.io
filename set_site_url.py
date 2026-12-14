"""Replace the site's base URL in every page, the sitemap and robots.txt.

Usage: python3 web/set_site_url.py https://example.github.io
"""
import pathlib
import sys

OLD = "https://shgiants.github.io"


def main() -> None:
    if len(sys.argv) != 2 or not sys.argv[1].startswith("https://"):
        sys.exit("usage: python3 web/set_site_url.py https://<new base url>")
    new = sys.argv[1].rstrip("/")
    root = pathlib.Path(__file__).resolve().parent
    changed = []
    for path in list(root.rglob("*.html")) + [root / "sitemap.xml", root / "robots.txt"]:
        text = path.read_text(encoding="utf-8")
        if OLD in text:
            path.write_text(text.replace(OLD, new), encoding="utf-8")
            changed.append(path.relative_to(root))
    print(f"{OLD} -> {new} in {len(changed)} files:", *changed, sep="\n  ")


if __name__ == "__main__":
    main()
