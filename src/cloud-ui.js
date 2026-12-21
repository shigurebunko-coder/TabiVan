import { icon as i } from './icons.js'
import { escape as esc } from './util.js'
import { format, importData } from './transfer.js'

const statusText = {
  local: '仅本机保存',
  pending: '等待同步',
  syncing: '正在同步',
  synced: '已同步',
  offline: '离线 · 联网后同步',
  auth: '请登录同步',
  account: '账号不同，已暂停',
  large: '数据太大，未上传',
  storage: '本机保存失败',
  invalid: '数据异常，已暂停',
  stale: '正在等待重试',
  unavailable: '暂时无法连接',
  mismatch: '云端内容不同，请重新核对',
}
const offlineText = {
  ready: '可离线使用',
  loading: '正在准备离线地图和行程…',
  error: '离线包未就绪',
  unsupported: '当前浏览器不支持离线安装',
}
const compact = {
  synced: '已同步',
  syncing: '同步中',
  pending: '待同步',
  local: '已保存',
  offline: '已存本机',
  storage: '未保存',
}
export function cloudPanel({ hosted, btn, dialog, site, snapshot, merge, retry, reinstall, toast }) {
  const heading = hosted ? '行程与同步' : '行程与备份'
  let status = hosted ? 'syncing' : 'local',
    offline = 'loading',
    last = '',
    verified = ''
  const line = (key, label) =>
    '<div class="row between"><span>' +
    label +
    '</span><span class="data-state" data-state="' +
    key +
    '"></span></div>'
  function refresh() {
    const { plans, favorites } = snapshot()
    const labels = {
      cloud: statusText[status] || statusText.unavailable,
      cache: offlineText[offline],
      count: plans.length + ' 条行程 · ' + favorites.length + ' 个收藏',
      last: verified || (last ? '上次同步 ' + last : ''),
      chip: compact[status] || '未同步',
    }
    document.querySelectorAll('[data-state]').forEach((el) => {
      el.textContent = labels[el.dataset.state]
      el.classList.toggle(
        'needs-attention',
        el.dataset.state === 'cache'
          ? ['error', 'unsupported'].includes(offline)
          : !compact[status] && ['cloud', 'chip'].includes(el.dataset.state),
      )
    })
    document
      .querySelectorAll('[data-login]')
      .forEach(
        (el) =>
          (el.hidden =
            status !== 'auth' && !(status === 'pending' && el.contains(document.activeElement))),
      )
    document.querySelectorAll('[data-logout]').forEach((el) => (el.hidden = status !== 'synced'))
    document
      .querySelectorAll('[data-act="offlineRetry"]')
      .forEach((el) => (el.hidden = offline !== 'error'))
    const save = document.querySelector('#dock [data-act="save"]')
    if (save)
      save.innerHTML =
        i(
          status === 'synced' || status === 'local'
            ? 'Check'
            : status === 'pending' || status === 'syncing'
              ? 'RefreshCw'
              : status === 'offline'
                ? 'Wifi'
                : 'TriangleAlert',
          16,
        ) +
        '<span data-state="chip">' +
        labels.chip +
        '</span>'
  }
  const row = (act, text) => btn(act, text + i('ChevronRight', 16), 'row between')
  const profile = () =>
    btn('save', heading + '<span data-state="cloud"></span>', 'row between') +
    btn('install', '离线使用与安装<span data-state="cache"></span>', 'row between')
  async function session(login) {
    if (!__TABIVAN_SYNC__ || !hosted) return
    const message = document.getElementById('session-error')
    if (location.protocol !== 'https:') {
      message.textContent = '请在自托管的 HTTPS 网址登录。'
      return
    }
    const input = document.getElementById('sync-key')
    const secret = login ? input.value.trim() : ''
    if (login && !/^[a-f0-9]{64}$/i.test(secret)) {
      message.textContent = '请输入 64 位十六进制密钥。'
      return
    }
    input.value = ''
    const button = document.querySelector(login ? '[data-act="login"]' : '[data-act="logout"]')
    button.disabled = true
    message.textContent = ''
    try {
      const reply = await fetch('/api/session', {
        method: login ? 'POST' : 'DELETE',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json' },
        body: login ? JSON.stringify({ secret }) : undefined,
      })
      if (!reply.ok) {
        message.textContent = reply.status === 401 ? '密钥不正确。' : '同步服务暂时不可用。'
        return
      }
      status = login ? 'syncing' : 'auth'
      verified = last = ''
      refresh()
      if (login) retry()
      else toast('已退出同步，本机数据仍然保留')
    } catch {
      message.textContent = '无法连接同步服务，请检查网络。'
    } finally {
      button.disabled = false
    }
  }
  const actions = {
    save() {
      dialog(
        heading,
        line('count', '本机数据') +
          line('cloud', hosted ? '自动同步' : '保存方式') +
          line('cache', '离线查看') +
          (hosted
            ? '<p class="fine" data-state="last"></p><p>登录后，行程和收藏会同步到这台服务器。离线修改会在联网并打开应用后上传。私人笔记只留在本机。</p>' +
              '<div data-login hidden><label class="field">自托管同步密钥<input id="sync-key" type="password" maxlength="64" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></label>' +
              btn('login', '登录并合并本机行程', 'subbtn wide') +
              '</div>' +
              '<div data-logout hidden>' +
              btn('logout', '退出同步，保留本机数据', 'subbtn wide') +
              '</div><p class="red" id="session-error" role="alert"></p>'
            : '<p>行程和收藏只保存在当前浏览器。换设备或清除网站数据前，请先导出备份。自定义地点文件和私人笔记需要另行保留。</p>') +
          row('install', '离线使用与安装') +
          row('exportData', '导出行程和收藏') +
          row('importData', '导入行程和收藏'),
        hosted ? btn('retrySync', i('RefreshCw', 16) + '立即同步并核对', 'primary wide') : '',
      )
      refresh()
    },
    install() {
      dialog(
        '离线使用与安装',
        line('cache', '本机离线包') +
          '<p>首次联网打开时请等待「可离线使用」。行程、收藏和基础地图可以离线查看。详细地图、外部导航和同步需要联网。</p>' +
          btn('offlineRetry', '重新下载离线包', 'subbtn wide') +
          '<h3>在 iPhone 上安装</h3><p>用 Safari 打开已部署的 HTTPS 网址。点分享，选「添加到主屏幕」，开启「作为网页 App 打开」后添加。</p><p>从主屏幕打开一次，确认这里显示「可离线使用」，并在「我的行程」中检查行程。清除网站数据会移除离线内容和未同步的修改。</p>' +
          btn('copyURL', i('ExternalLink', 16) + '复制应用网址', 'subbtn wide'),
      )
      refresh()
    },
    login() {
      return session(true)
    },
    logout() {
      return session(false)
    },
    retrySync() {
      retry()
    },
    offlineRetry() {
      reinstall()
    },
    async copyURL() {
      const href = new URL('.', location.href).href
      try {
        await navigator.clipboard.writeText(href)
        document.querySelector('[data-act="copyURL"]').textContent = '网址已复制'
      } catch {
        dialog('应用网址', '<p class="copy-path">' + esc(href) + '</p>')
      }
    },
    exportData() {
      dialog(
        '导出行程和收藏',
        '<p>包含 <span data-state="count"></span>，不含私人笔记和地点库。请妥善保管，导入前先确保两端的地点编号一致。</p><label class="field">泊野备份<textarea readonly spellcheck="false" id="transfer"></textarea></label>',
        btn('copyData', '复制备份', 'primary wide'),
      )
      document.getElementById('transfer').value = JSON.stringify({ format, ...snapshot() })
      refresh()
    },
    async copyData() {
      const input = document.getElementById('transfer')
      input.select()
      try {
        await navigator.clipboard.writeText(input.value)
        document.querySelector('[data-act="copyData"]').textContent = '备份已复制'
      } catch {
        document.querySelector('[data-act="copyData"]').textContent = '请手动复制已选内容'
      }
    },
    importData() {
      dialog(
        '导入行程和收藏',
        '<p>只添加缺少的行程和收藏。完全相同的行程只补上缺失的上一版，保留当前路线。</p><label class="field">粘贴泊野备份<textarea id="transfer" spellcheck="false" autocorrect="off" autocapitalize="off"></textarea></label><p role="alert" id="transferError" class="red"></p>',
        btn('mergeData', '合并到泊野', 'primary wide'),
      )
    },
    mergeData() {
      const before = snapshot()
      let next
      try {
        next = importData(document.getElementById('transfer').value, before, site)
      } catch {
        document.getElementById('transferError').textContent =
          '无法识别这份备份，请检查地点库和备份内容。'
        return
      }
      if (!merge(next)) {
        document.getElementById('transferError').textContent = '本机存储空间不足，请保留原备份。'
        return
      }
      const histories = next.plans.filter(
        (p) => p.previousVersion && before.plans.some((q) => q.key === p.key && !q.previousVersion),
      ).length
      toast(
        '已添加 ' +
          (next.plans.length - before.plans.length) +
          ' 条行程和 ' +
          (next.favorites.length - before.favorites.length) +
          ' 个收藏' +
          (histories ? '，补齐 ' + histories + ' 份历史' : ''),
      )
    },
  }
  return {
    profile,
    refresh,
    actions,
    cache(value) {
      offline = value
      refresh()
    },
    status(value, check) {
      status = value
      if (value === 'synced')
        last = new Date().toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      if (value !== 'synced') verified = ''
      else if (check)
        verified =
          last + ' 已核对云端，' + check.trips + ' 条行程和 ' + check.favorites + ' 个收藏与本机一致'
      refresh()
    },
  }
}
