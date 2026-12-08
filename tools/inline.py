# Inlines dist-single/ (one JS + one CSS) into Arena6v6-offline.html, a single file that opens from disk with no server.
import re, pathlib
d = pathlib.Path(__file__).resolve().parent.parent / 'dist-single'
h = (d / 'index.html').read_text()
h = re.sub(r'<link rel="stylesheet"[^>]*href="\./(assets/[^"]+\.css)"[^>]*>', lambda m: '<style>' + (d / m.group(1)).read_text() + '</style>', h)
h = re.sub(r'<script type="module" crossorigin src="\./(assets/[^"]+\.js)"></script>', lambda m: '<script type="module">' + (d / m.group(1)).read_text().replace('</script', '<\\/script') + '</script>', h)
assert 'assets/' not in h
(d.parent / 'Arena6v6-offline.html').write_text(h)
print('Arena6v6-offline.html', len(h), 'bytes')
