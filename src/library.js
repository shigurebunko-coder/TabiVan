import { parseCatalog } from './catalog.js'
import { escape as esc } from './util.js'

export function combineLibraries(base, custom) {
  const ids = new Set(base.sites.map((p) => p.id))
  const extra = custom.sites.filter((p) => !ids.has(p.id))
  return { added: extra.length, sites: [...base.sites, ...extra] }
}

export function libraryUI({ built, extra, hosted, btn, dialog, store }) {
  let candidate
  const counts = (lib) =>
    lib.sites.length +
    ' 个泊点 · ' +
    lib.sites.reduce((total, p) => total + p.spots.length, 0) +
    ' 个周边地点'
  function show() {
    candidate = null
    dialog(
      '地点库',
      '<h3>' +
        esc(built.name) +
        '</h3><p>' +
        counts(built) +
        '</p>' +
        (built.demo
          ? '<p>内置地点和店铺均为虚构，坐标、价格和营业时间仅作演示。体验时请勿前往。</p>'
          : '') +
        (extra.sites.length ? '<h3>本机导入</h3><p>' + counts(extra) + '</p>' : '') +
        (hosted
          ? '<p>同步版使用部署时提供的地点库，确保所有设备上的地点编号一致。要替换地点库，请参考自托管文档。</p>'
          : '<h3>导入自己的地点</h3><p>选择符合示例格式的 JSON 文件，最多 3 MB。重复编号会跳过，文件只保存在本机。</p>' +
            '<label class="field">选择地点文件<input type="file" id="library-file" accept=".json,application/json"></label><p role="status" id="library-result"></p>') +
        '<a download="tabivan-example.json" href="example.json">下载 JSON 格式示例（1 个新泊点）</a>',
      hosted ? '' : btn('commitLibrary', '添加到地点库', 'primary wide'),
    )
    if (hosted) return
    const input = document.getElementById('library-file'),
      message = document.getElementById('library-result')
    const button = document.querySelector('[data-act="commitLibrary"]')
    button.disabled = true
    input.onchange = async () => {
      const file = input.files[0]
      candidate = null
      button.disabled = true
      message.textContent = ''
      if (!file) return
      try {
        if (file.size > 3 * 1024 * 1024) throw Error('文件超过 3 MB')
        const parsed = parseCatalog(JSON.parse(await file.text()))
        if (file !== input.files[0]) return
        const merged = combineLibraries({ sites: [...built.sites, ...extra.sites] }, parsed)
        const duplicate = parsed.sites.length - merged.added
        message.textContent =
          '可新增 ' + merged.added + ' 个泊点' + (duplicate ? '，跳过 ' + duplicate + ' 个重复编号' : '')
        if (!merged.added) return
        candidate = merged.sites.slice(built.sites.length)
        button.disabled = false
      } catch (e) {
        message.textContent = e instanceof SyntaxError ? '文件不是有效的 JSON。' : e.message
      }
    }
  }
  return {
    library: show,
    commitLibrary() {
      if (!candidate || hosted) return
      if (store('places', candidate)) location.reload()
      else document.getElementById('library-result').textContent = '本机空间不足，请缩小文件后重试。'
    },
  }
}
