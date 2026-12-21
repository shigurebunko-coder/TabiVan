import { coordinates, searchablePlaces, lookup, addIndex, insertion, skillText } from './stops.js'
import { escape as esc, clock, labels, duration } from './util.js'
import { mealTitle } from './meals.js'
import { schedule } from './planner.js'
const $ = (id) => document.getElementById(id)
const field = (label, input) => '<label class="field">' + label + input + '</label>'
const places = ['附近', '地点库', '地图选点']
export function stopEditor({ current, dialog, close, btn, i, poiRow, pick, apply, toast }) {
  let catalog,
    hits = [],
    draft = {},
    candidate,
    search = '',
    pageIndex = 0
  function show(page = 0) {
    pageIndex = page
    const { s, day, plan } = current()
    const tabs =
      '<div class="editor-tabs">' +
      places.map((t, n) => btn('extra:tab:' + n, t, 'day' + (n === page ? ' selected' : ''))).join('') +
      '</div>'
    const head = '添加到第' + (day ? '二' : '一') + '天'
    if (page === 0) {
      const choices = s.spots.filter((p) => !plan.days[day].includes(p.idx))
      dialog(
        head,
        tabs +
          (choices.map((p) => poiRow(p, 'extra:near:' + p.idx, i('Plus', 18))).join('') ||
            '<p>附近没有更多候选。可搜索地点库或直接在地图上选点。</p>'),
      )
    } else if (page === 1) {
      dialog(
        head,
        tabs +
          field(
            '搜索本地收录的日本地点',
            '<input id="place-search" type="search" placeholder="景点、商店、餐厅或地区">',
          ) +
          '<div id="found"><p class="fine">也能找沿途和返程地点。没找到时，可以点「地图选点」直接添加。</p></div>',
      )
      const input = $('place-search')
      const searchResults = () => {
        search = input.value
        if (!catalog)
          catalog = searchablePlaces({ poi: current().all.flatMap((s) => s.spots) }, current().all)
        hits = lookup(catalog, search, s)
        $('found').innerHTML =
          hits.map((p, n) => poiRow(p, 'extra:hit:' + n, i('Plus', 17))).join('') ||
          '<p>没有匹配项，可改用地图选点。</p>'
      }
      input.oninput = searchResults
      if (search) {
        input.value = search
        searchResults()
      }
      input.focus()
    } else {
      const options = {
        view: '观光',
        lunch: '午餐',
        dinner: '晚餐',
        coffee: '咖啡',
        snack: '茶点',
        bath: '洗浴',
        shop: '补给',
      }
      dialog(
        head,
        tabs +
          field(
            '地点名称',
            '<input id="place-name" maxlength="100" required placeholder="日文名或具体分店" value="' +
              esc(draft.name) +
              '">',
          ) +
          field(
            '纬度、经度或含坐标的地图链接',
            '<input id="place-coords" required placeholder="35.6812, 139.7671" value="' +
              esc(draft.coords) +
              '">',
          ) +
          btn('extra:pick', i('MapPin', 16) + '在地图上选位置', 'linkbtn choosepoint') +
          '<div class="two-fields">' +
          field(
            '类型',
            '<select id="place-type">' +
              Object.entries(options)
                .map(
                  ([k, v]) =>
                    '<option value="' +
                    k +
                    '"' +
                    (draft.type === k ? ' selected' : '') +
                    '>' +
                    v +
                    '</option>',
                )
                .join('') +
              '</select>',
          ) +
          field(
            '停留分钟',
            '<input id="place-duration" type="number" min="5" max="480" step="5" required value="' +
              esc(draft.duration || 60) +
              '">',
          ) +
          '</div>' +
          field(
            '备注（选填）',
            '<textarea id="place-note" rows="2" maxlength="500" placeholder="营业时间、停车入口、预约要求或资料来源">' +
              esc(draft.note) +
              '</textarea>',
          ),
        btn('extra:custom', '预览插入位置' + i('ArrowRight', 17), 'primary wide'),
      )
      $('place-type').onchange = (e) => {
        $('place-duration').value = {
          view: 75,
          lunch: 60,
          dinner: 60,
          coffee: 40,
          snack: 35,
          bath: 90,
          shop: 30,
        }[e.target.value]
      }
    }
  }
  function read() {
    return {
      name: $('place-name').value.trim(),
      coords: $('place-coords').value.trim(),
      duration: +$('place-duration').value,
      type: $('place-type').value,
      note: $('place-note').value.trim(),
    }
  }
  function preview(p, position = 'auto') {
    const { s, day, plan, home } = current()
    const tmp = { ...s, spots: s.spots.slice() }
    const idx = addIndex(tmp, p)
    const suggestion = insertion(tmp, plan, day, idx, home, position)
    if (!suggestion) return toast('当天已有这个地点')
    candidate = {
      ...suggestion,
      idx,
      spots: tmp.spots.map((q) => (q.idx === idx ? { ...q, added: true } : q)),
    }
    const { row, calc } = suggestion
    const before = schedule(s, plan, home)
    const delta = calc.min - before.min
    const opts = plan.days[day].map((v, n) => [
      n,
      '在 ' + (v === 1 ? s.name : s.spots[v - 2].name) + ' 前',
    ])
    opts.push([opts.length, day ? '返家前' : '当天最后'])
    const item = tmp.spots[idx - 2]
    const warning = calc.warnings.map((x) => '<p class="red">' + esc(x) + '</p>').join('')
    const rows = calc.days[day],
      duplicateMeal = row.meal && rows.filter((r) => r.meal === row.meal).length > 1
    dialog(
      '添加停留点',
      '<h3>' +
        esc(item.name) +
        '</h3><p>' +
        esc(item.address || item.desc || '') +
        '</p><p>' +
        esc(mealTitle(item) || labels[item.kind]) +
        ' · 预计 ' +
        clock(row.arrive) +
        ' 到达，' +
        clock(row.leave) +
        ' 离开<br>全程驾驶' +
        (delta > 0
          ? '增加约 ' + duration(delta)
          : delta < 0
            ? '减少约 ' + duration(-delta)
            : '时间不变') +
        '</p>' +
        field(
          '插入位置',
          '<select id="placement"><option value="auto">按车程和时间推荐</option>' +
            opts
              .map(
                ([k, label]) =>
                  '<option value="' +
                  k +
                  '"' +
                  (String(k) === String(position) ? ' selected' : '') +
                  '>' +
                  esc(label) +
                  '</option>',
              )
              .join('') +
            '</select>',
        ) +
        '<p class="fine">' +
        rows
          .map(
            (r) =>
              '<span class="' +
              (r.idx === idx ? 'new-stop' : '') +
              '">' +
              esc(r.idx === 0 ? home.name : r.idx === 1 ? s.name : tmp.spots[r.idx - 2].name) +
              '</span>',
          )
          .join(' → ') +
        '</p>' +
        (duplicateMeal
          ? '<p class="red">同一餐已有餐厅。若只想换店，请从原餐厅点「换一站」。</p>'
          : '') +
        warning,
      btn('extra:edit', pageIndex === 2 ? '返回修改' : '重新选择', 'subbtn') +
        btn('extra:apply', '加入第' + (day ? '二' : '一') + '天', 'primary grow'),
    )
    $('placement').onchange = (e) => preview(p, e.target.value)
  }
  function handle(action, v) {
    const { s, plan, home, calc } = current()
    switch (action) {
      case 'open':
        draft = {}
        search = ''
        return show()
      case 'tab':
        if (pageIndex === 2) draft = read()
        return show(+v)
      case 'near':
        return preview(s.spots[+v - 2])
      case 'hit':
        return preview(hits[+v])
      case 'pick': {
        draft = read()
        close()
        return pick(coordinates(draft.coords) || s, (point) => {
          if (point) draft.coords = point.lat.toFixed(6) + ', ' + point.lng.toFixed(6)
          show(2)
        })
      }
      case 'custom': {
        draft = read()
        const xy = coordinates(draft.coords)
        const invalid = (id, msg) => {
          const input = $(id)
          input.setCustomValidity(msg)
          input.reportValidity()
          input.oninput = () => input.setCustomValidity('')
        }
        if (!draft.name) return invalid('place-name', '请填写地点名')
        if (!xy)
          return invalid(
            'place-coords',
            '请用日本境内的纬度、经度。短链接和仅含地图中心的链接无法定位。',
          )
        if (!$('place-duration').reportValidity()) return
        const coffee = draft.type === 'coffee',
          snack = coffee || draft.type === 'snack'
        const food = snack || ['lunch', 'dinner'].includes(draft.type)
        return preview({
          ...xy,
          name: draft.name,
          id: 'custom-' + Date.now(),
          custom: true,
          kind: food ? 'food' : draft.type,
          ...(food ? { meal: snack ? 'snack' : 'main', coffee, slot: draft.type } : {}),
          duration: draft.duration,
          desc: draft.note || '自选地点 · 请核对开放时间',
        })
      }
      case 'edit':
        return show(pageIndex)
      case 'apply':
        return apply(candidate)
      case 'skill': {
        dialog(
          '复制行程',
          '<p>可复制到备忘录或交给旅行助手检查。请确认内容后再分享。</p>' +
            '<p id="skill-brief" tabindex="0">' +
            esc(skillText(s, plan, home, calc)) +
            '</p>' +
            '<label class="skill-details"><input type="checkbox" id="skill-details">附上地点坐标和自选地点备注</label>',
          btn('extra:copy', i('BookOpen', 17) + '复制行程', 'primary wide'),
        )
        $('skill-details').onchange = (e) => {
          const brief = $('skill-brief')
          brief.textContent = skillText(s, plan, home, calc, e.target.checked)
          brief.scrollTop = 0
        }
        return
      }
      case 'copy': {
        const text = $('skill-brief')
        const select = () => {
          text.focus()
          window.getSelection().selectAllChildren(text)
          toast('已选中，请复制所选内容')
        }
        if (!navigator.clipboard?.writeText) return select()
        return navigator.clipboard.writeText(text.textContent).then(() => {
          close()
          toast('行程已复制')
        }, select)
      }
    }
  }
  return handle
}
