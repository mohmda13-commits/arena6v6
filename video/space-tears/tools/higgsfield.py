"""
higgsfield.py - generate the short's stills with the Higgsfield API.

  python3 -I tools/higgsfield.py tools/prompts.json            # all shots that are missing
  python3 -I tools/higgsfield.py tools/prompts.json s01 s15     # just these
  python3 -I tools/higgsfield.py --probe                        # auth check

The API key is never read here: the session's network proxy adds the
`Authorization: Key ...` header to requests for api.higgsfield.ai.
Results are saved to assets/images/raw/<id>_<n>.<ext> and logged to raw/log.json.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = 'https://api.higgsfield.ai'
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
RAW = os.path.join(ROOT, 'assets', 'images', 'raw')
UA = 'fors-short-builder/1.0'


def call(method, url, body=None, headers=None, timeout=90):
    data = json.dumps(body).encode() if body is not None else None
    h = {'User-Agent': UA, 'Accept': 'application/json'}
    if data is not None:
        h['Content-Type'] = 'application/json'
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw[:1] in (b'{', b'[') else raw)
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors='replace')
        return e.code, txt


def submit(model, args):
    st, res = call('POST', f'{API}/{model}', args)
    if st >= 300:
        raise RuntimeError(f'submit {model} -> HTTP {st}: {res}')
    return res


def wait(req, every=3.0, limit=600):
    rid = req.get('request_id')
    url = req.get('status_url') or f'{API}/requests/{rid}/status'
    t0 = time.time()
    while time.time() - t0 < limit:
        st, res = call('GET', url)
        if st >= 300:
            raise RuntimeError(f'status HTTP {st}: {res}')
        s = res.get('status')
        if s == 'completed':
            return res
        if s in ('failed', 'nsfw', 'canceled'):
            raise RuntimeError(f'job {rid} ended: {s} {res}')
        time.sleep(every)
    raise TimeoutError(rid)


def download(url, path):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=120) as r, open(path, 'wb') as f:
        f.write(r.read())


def upload(path):
    ext = os.path.splitext(path)[1].lower()
    ctype = 'image/png' if ext == '.png' else 'image/jpeg'
    st, res = call('POST', f'{API}/files/generate-upload-url', {'content_type': ctype})
    if st >= 300:
        raise RuntimeError(f'upload url HTTP {st}: {res}')
    h = res.get('upload_headers') or {'Content-Type': ctype}
    req = urllib.request.Request(res['upload_url'], data=open(path, 'rb').read(), method='PUT', headers=h)
    urllib.request.urlopen(req, timeout=120).read()
    return res['public_url']


def images_of(res):
    out = []
    for k in ('images', 'output', 'result', 'outputs'):
        v = res.get(k)
        if isinstance(v, list):
            for it in v:
                if isinstance(it, dict) and it.get('url'):
                    out.append(it['url'])
                elif isinstance(it, str):
                    out.append(it)
        elif isinstance(v, dict) and v.get('url'):
            out.append(v['url'])
    if not out and isinstance(res.get('video'), dict):
        out.append(res['video']['url'])
    return out


def main():
    os.makedirs(RAW, exist_ok=True)
    if sys.argv[1:2] == ['--probe']:
        print(call('GET', f'{API}/requests/00000000-0000-0000-0000-000000000000/status'))
        return
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    only = set(sys.argv[2:])
    logp = os.path.join(RAW, 'log.json')
    log = json.load(open(logp)) if os.path.exists(logp) else {}
    for shot in spec['shots']:
        sid = shot['id']
        if only and sid not in only:
            continue
        if not only and any(f.startswith(sid + '_') for f in os.listdir(RAW)):
            continue
        model = shot.get('model', spec['model'])
        args = dict(spec.get('defaults', {}))
        args.update(shot.get('args', {}))
        prompt = shot['prompt']
        if spec.get('style'):
            prompt = prompt + ' ' + spec['style']
        args['prompt'] = prompt
        if shot.get('ref'):
            refs = []
            for r in shot['ref']:
                if r.startswith('http'):
                    refs.append(r)
                else:
                    if r not in log or not log[r].get('urls'):
                        raise RuntimeError(f'{sid}: reference {r} not generated yet')
                    refs.append(log[r]['urls'][0])
            args[shot.get('ref_field', 'image_urls')] = refs
        t0 = time.time()
        print(f'[{sid}] submit {model}', flush=True)
        req = submit(model, args)
        res = wait(req)
        urls = images_of(res)
        if not urls:
            raise RuntimeError(f'{sid}: no media in result {res}')
        files = []
        for k, u in enumerate(urls):
            ext = os.path.splitext(u.split('?')[0])[1] or '.png'
            p = os.path.join(RAW, f'{sid}_{k}{ext}')
            download(u, p)
            files.append(os.path.relpath(p, ROOT))
        log[sid] = {'model': model, 'args': args, 'request_id': req.get('request_id'), 'urls': urls, 'files': files,
                    'secs': round(time.time() - t0, 1)}
        json.dump(log, open(logp, 'w'), indent=1, ensure_ascii=False)
        print(f'[{sid}] done in {time.time() - t0:.0f}s -> {files}', flush=True)


if __name__ == '__main__':
    main()
