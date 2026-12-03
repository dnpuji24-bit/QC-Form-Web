from pathlib import Path
import json
import re

root = Path(__file__).resolve().parents[1]
hosting = json.loads((root / 'firebase.json').read_text(encoding='utf-8'))['hosting']
manifest = json.loads((root / 'public/react/manifest.webmanifest').read_text(encoding='utf-8'))
entry = (root / 'src/main.tsx').read_text(encoding='utf-8')

assert hosting['public'] == 'public'
for route in ('/', '/index.html', '/react'):
    assert any(rule['destination'] == '/react/' and (
        rule.get('source') == route or re.fullmatch(rule['regex'], route)
    ) for rule in hosting['redirects'])
assert any(rule['source'] == '/react/**' and rule['destination'] == '/react/index.html' for rule in hosting['rewrites'])
assert manifest['start_url'] == '/react/'
assert '/react/sw.js' in entry and '<NativePortalSession>' in entry
for name in ('public/app.js', 'Code.gs', 'FirebaseProvisioning.gs', 'appsscript.json'):
    assert not (root / name).exists(), name

blocked = re.compile(r'script\.google(?:usercontent)?\.com', re.I)
for directory in ('src', 'public'):
    for path in (root / directory).rglob('*'):
        if path.is_file() and path.suffix in {'.ts', '.tsx', '.mjs', '.html', '.js'}:
            assert not blocked.search(path.read_text(encoding='utf-8')), path

print('React Hosting, PWA and legacy transport checks: OK')
