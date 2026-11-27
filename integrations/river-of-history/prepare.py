"""Prepare the pinned upstream checkout, keeping the CHGIS prefecture layer."""
import json
import pathlib
import subprocess
import sys

root = pathlib.Path(sys.argv[1]).resolve()
base = 'https://river-of-history.shoumiren.online/'
index = root / 'index.html'
index.write_bytes(index.read_bytes().replace(b'\r\n', b'\n'))
# Rebuild every bundle from the unmodified source data so the 郡/州/府 layer ships.
subprocess.run(['node', 'scripts/build_atlas.js'], cwd=root, check=True, stdout=subprocess.DEVNULL)
subprocess.run(['node', 'scripts/build_seo_topics.js', '--html-only'], cwd=root, check=True, stdout=subprocess.DEVNULL)
# Rewrite deployment URLs, retaining the original GitHub attribution.
for folder in ('js', 'topics'):
    for p in (root / folder).rglob('*'):
        if p.is_file() and p.suffix in ('.html', '.js'):
            text = p.read_text(encoding='utf-8')
            text = text.replace('https://deanchen.me/jiangshan-map/', base)
            p.write_text(text, encoding='utf-8')
p = root / 'js/app.js'
text = p.read_text(encoding='utf-8')
text = text.replace("this._id('txt-seal').textContent = this.uiStr('brand_seal', '江山时序');", "this._id('txt-seal').textContent = this.locale === 'en' ? 'River of History' : '历史长河';")
text = text.replace('document.title = pageTitle;', "document.title = (isEn ? 'River of History' : '历史长河') + ' · ' + pageTitle;")
p.write_text(text, encoding='utf-8')
p = root / 'index.html'
text = p.read_text(encoding='utf-8').replace('https://deanchen.me/jiangshan-map/', base)
text = text.replace('<title>', '<title>历史长河 · ', 1)
text = text.replace('id="txt-seal">江山时序', 'id="txt-seal">历史长河')
text = text.replace('</div>\n      <div class="control-strip"', '<p class="deployment-note"><a href="https://shoumiren.online/#history-river">返回守密人官网</a> · 基于<a href="https://github.com/DeanChensj/jiangshan-map" target="_blank" rel="noopener noreferrer">江山时序</a>的第三方部署 · <a href="/source.tar.gz">GPL-3.0 源码</a><span>郡州府边界源自 CHGIS V6（© Fairbank Center for Chinese Studies, Harvard University &amp; Center for Historical Geographical Studies, Fudan University, 2016）；历史疆域为示意，非权威测绘。</span></p></div>\n      <div class="control-strip"', 1)
text = text.replace('</head>', '<style>.deployment-note{font:12px/1.6 sans-serif;margin:7px 0 0;color:#5d554a;max-width:560px}.deployment-note a{color:inherit;text-decoration:underline}.deployment-note span{display:block}@media(max-width:600px){.deployment-note{font-size:10px;max-width:225px}}</style></head>')
p.write_text(text, encoding='utf-8')
p = root / 'manifest.webmanifest'
doc = json.loads(p.read_text(encoding='utf-8'))
doc.update(name='历史长河 · River of History', short_name='历史长河')
p.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding='utf-8')
# app.js changed, so refresh the content hashes index.html carries.
subprocess.run(['node', 'scripts/sync_version.js'], cwd=root, check=True, stdout=subprocess.DEVNULL)
(root / 'DEPLOYMENT.md').write_text('历史长河 / River of History\n\n基于江山时序的第三方部署，非官方站点。\n上游：https://github.com/DeanChensj/jiangshan-map\n固定提交：6cf54981df50fc745e534995e13f8b18f21810cc\n修改：部署地址与品牌、官网返回入口和源码下载；保留全部 221 幅快照的郡 / 州 / 府图层并重建所有地图包。未转载上游预览截图。\nCHGIS 引用：CHGIS, Version: 6. © Fairbank Center for Chinese Studies of Harvard University and the Center for Historical Geographical Studies at Fudan University, 2016.\n郡 / 州 / 府边界不适用 GPL-3.0，仅用于非商业的科普展示，不得再分发；其余代码与数据遵循 GPL-3.0，详见 LICENSE 和 README_ZH.md。\n', encoding='utf-8')
print('Deployment prepared with prefecture layer retained')
