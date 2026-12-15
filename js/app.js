/* 초등학교 기준 이사 후보 단지 비교 — 바닐라 JS + Leaflet */
(function () {
  'use strict';

  const DATA = window.APP_DATA;
  if (!DATA) {
    document.body.innerHTML = '<p style="padding:24px">data/bundle.js 가 없습니다. <code>node scripts/build-data.mjs</code> 를 실행하세요.</p>';
    return;
  }

  // ---------- 상수 ----------
  const PRICE_BANDS = [
    { max: 6, color: 'var(--p1)', hex: '#2e9d5b', label: '~6억' },
    { max: 10, color: 'var(--p2)', hex: '#2d7fd0', label: '6~10억' },
    { max: 15, color: 'var(--p3)', hex: '#e48a1f', label: '10~15억' },
    { max: Infinity, color: 'var(--p4)', hex: '#d2393b', label: '15억~' },
  ];
  const UNKNOWN_HEX = '#9aa0aa';

  const REGION_GROUPS = [
    { city: '용인 수지', regions: ['수지 풍덕천동', '수지 신봉동'] },
    { city: '성남 분당', regions: ['분당 구미동', '분당 금곡동', '분당 정자동'] },
    { city: '용인 기흥', regions: ['기흥 신갈동', '기흥 구갈동'] },
  ];

  const REGION_NOTES = [
    {
      title: '수지 풍덕천동', regions: ['수지 풍덕천동'],
      points: [
        '과밀 학교가 많아요.',
        '신월초 안에 거점형 늘봄공유학교가 있고, 신월·수지·정평·풍천·토월초 5개 학교가 함께 이용해요.',
        '학원이 많아요(반경 1km 안에 300~450곳).',
      ],
    },
    {
      title: '분당 미금역·구미동 (금곡동 포함)', regions: ['분당 구미동', '분당 금곡동'],
      points: [
        '학생 수가 줄어드는 추세예요(오리초는 학년당 1학급).',
        '구미동은 공동 통학구역이에요.',
        '금곡동 청솔중은 2027년 2월 폐교 예정이에요.',
      ],
    },
    {
      title: '분당 정자동', regions: ['분당 정자동'],
      points: ['늘푸른초는 백현중 배정권이라 과밀이에요.', '성남정자초 주변에 학원이 가장 많아요.'],
    },
    {
      title: '기흥 신갈역·기흥역', regions: ['기흥 신갈동', '기흥 구갈동'],
      points: [
        '가격대가 가장 낮아요.',
        '구갈동은 공동 통학구역이에요.',
        '기흥역세권에는 중학교가 없어서 가장 가까운 곳도 약 1.5km(도보 20분 이상) 떨어져 있어요.',
      ],
    },
  ];

  const STAR_KEY = 'school-map.starred.v1';
  const NA = '<span class="hint">정보 없음</span>';

  // ---------- 데이터 준비 ----------
  const schools = DATA.schools;
  const schoolByName = Object.fromEntries(schools.map(s => [s.name, s]));
  const complexes = DATA.complexes;
  const complexByKey = Object.fromEntries(complexes.map(c => [c.key, c]));
  const allRegions = REGION_GROUPS.flatMap(g => g.regions);

  // 학교별 주변 단지 (CSV 순서 유지)
  const aptsBySchool = {};
  for (const c of complexes) {
    for (const rel of c.schools) {
      (aptsBySchool[rel.school] ||= []).push({ complex: c, distance_m: rel.distance_m, assigned: rel.assigned });
    }
  }

  // ---------- 상태 ----------
  const state = {
    regions: new Set(allRegions),
    priceMin: 0,
    priceMax: 35,
    builtFrom: 0,
    minHouseholds: 0,
    sizes: new Set(['small', 'medium', 'large']),
    includeUnknown: true,
    onlyStars: false,
    selectedSchool: null,
    detailSort: 'default',
    compare: { type: null, ids: [] },
    starred: new Set(loadStars()),
  };

  function loadStars() {
    try { return JSON.parse(localStorage.getItem(STAR_KEY)) || []; } catch { return []; }
  }
  function saveStars() {
    try { localStorage.setItem(STAR_KEY, JSON.stringify([...state.starred])); } catch { /* 저장 불가(사생활 모드 등) */ }
  }

  // ---------- 포맷터 ----------
  const fmtPrice = v => (v == null ? NA : `${trimNum(v)}억`);
  const fmtNum = (v, unit = '') => (v == null ? NA : `${v.toLocaleString('ko-KR')}${unit}`);
  const trimNum = v => (Math.round(v * 100) / 100).toString();
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const priceBand = p => (p == null ? null : PRICE_BANDS.find(b => p < b.max));
  const priceHex = p => priceBand(p)?.hex ?? UNKNOWN_HEX;
  const schoolSize = s => (s.students == null ? null : s.students < 500 ? 'small' : s.students > 1000 ? 'large' : 'medium');
  const SIZE_LABEL = { small: '소규모', medium: '중간', large: '과밀' };
  const sizeTag = s => {
    const z = schoolSize(s);
    return z ? `<span class="size-tag ${z}">${SIZE_LABEL[z]}</span>` : '';
  };
  const regionNoteFor = region => REGION_NOTES.find(n => n.regions.includes(region));

  // ---------- 필터 ----------
  function schoolVisible(s) {
    if (!state.regions.has(s.region)) return false;
    const z = schoolSize(s);
    if (z && !state.sizes.has(z)) return false;
    return true;
  }

  function complexPasses(c) {
    if (state.onlyStars && !state.starred.has(c.key)) return false;
    // 관련 학교 중 하나라도 보이는 학교여야 함
    if (!c.schools.some(r => schoolByName[r.school] && schoolVisible(schoolByName[r.school]))) return false;
    const unk = state.includeUnknown;
    if (c.price == null) { if (!unk) return false; }
    else if (c.price < state.priceMin || c.price > state.priceMax) return false;
    if (state.builtFrom) {
      if (c.built_year == null) { if (!unk) return false; }
      else if (c.built_year < state.builtFrom) return false;
    }
    if (state.minHouseholds) {
      if (c.households == null) { if (!unk) return false; }
      else if (c.households < state.minHouseholds) return false;
    }
    return true;
  }

  // ---------- 지도 ----------
  const map = L.map('map', { zoomControl: true, preferCanvas: false }).setView([37.33, 127.1], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> 기여자',
  }).addTo(map);

  const radiusLayer = L.layerGroup().addTo(map);
  const aptLayer = L.layerGroup().addTo(map);
  const schoolLayer = L.layerGroup().addTo(map);
  const aptMarkers = {};
  const schoolMarkers = {};

  for (const s of schools) {
    if (!s.coord) continue;
    const icon = L.divIcon({ className: '', html: `<div class="school-marker" data-school="${esc(s.name)}">초</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
    const m = L.marker([s.coord.lat, s.coord.lng], { icon, zIndexOffset: 1000, title: s.name, keyboard: true });
    m.bindTooltip(s.name, { permanent: true, direction: 'bottom', offset: [0, 12], className: 'school-label' });
    m.on('click', () => selectSchool(s.name));
    schoolMarkers[s.name] = m;
  }

  for (const c of complexes) {
    if (!c.coord) continue;
    const m = L.circleMarker([c.coord.lat, c.coord.lng], aptStyle(c));
    m.bindPopup(() => complexPopup(c), { maxWidth: 300 });
    m.bindTooltip(c.name, { direction: 'top', offset: [0, -6] });
    aptMarkers[c.key] = m;
  }

  function aptStyle(c) {
    const starred = state.starred.has(c.key);
    return {
      radius: starred ? 9 : 7,
      color: starred ? '#f0a500' : '#ffffff',
      weight: starred ? 3 : 1.5,
      fillColor: priceHex(c.price),
      fillOpacity: 0.92,
    };
  }

  function complexPopup(c) {
    const div = document.createElement('div');
    div.className = 'popup';
    const rels = c.schools.map(r => {
      const d = r.assigned ? '<span class="tag assigned">배정 단지</span>' : `${r.distance_m}m`;
      return `<li><a href="#" data-school="${esc(r.school)}">${esc(r.school)}</a> · ${d}</li>`;
    }).join('');
    div.innerHTML = `
      <h3>${starBtn(c.key)} ${esc(c.name)}</h3>
      <div class="hint">${esc(c.regions.join(', '))}</div>
      <div class="row"><span>최근 실거래가</span><b>${fmtPrice(c.price)}</b></div>
      <div class="row"><span>세대수</span><span>${fmtNum(c.households, '세대')}</span></div>
      <div class="row"><span>준공연도</span><span>${c.built_year ?? NA}${c.built_year ? '년' : ''}</span></div>
      ${c.notes.length ? `<div class="hint" style="margin-top:4px">${esc(c.notes.join(' / '))}</div>` : ''}
      <div style="margin-top:6px"><b>관련 학교</b></div>
      <ul>${rels}</ul>
      <div class="actions"><button class="ghost ${inCompare('complex', c.key) ? 'on' : ''}" data-compare-complex="${esc(c.key)}">${inCompare('complex', c.key) ? '비교에서 빼기' : '비교에 담기'}</button></div>
      <div class="hint">실거래가는 평형 무관 최근 1건, 참고치입니다.</div>`;
    return div;
  }

  // ---------- 렌더 ----------
  function render() {
    // 학교 마커
    for (const s of schools) {
      const m = schoolMarkers[s.name];
      if (!m) continue;
      const vis = schoolVisible(s) || state.selectedSchool === s.name;
      if (vis && !schoolLayer.hasLayer(m)) schoolLayer.addLayer(m);
      if (!vis && schoolLayer.hasLayer(m)) schoolLayer.removeLayer(m);
    }
    document.querySelectorAll('.school-marker').forEach(el => el.classList.toggle('selected', el.dataset.school === state.selectedSchool));

    // 단지 마커
    let shown = 0, shownNoCoord = 0;
    for (const c of complexes) {
      const pass = complexPasses(c);
      if (pass) { shown++; if (!c.coord) shownNoCoord++; }
      const m = aptMarkers[c.key];
      if (!m) continue;
      m.setStyle(aptStyle(c));
      if (pass && !aptLayer.hasLayer(m)) aptLayer.addLayer(m);
      if (!pass && aptLayer.hasLayer(m)) aptLayer.removeLayer(m);
    }

    const visSchools = schools.filter(schoolVisible).length;
    document.getElementById('filter-summary').innerHTML =
      `학교 <b>${visSchools}</b>곳 · 단지 <b>${shown}</b>곳 표시` +
      (shownNoCoord ? `<br><span class="hint">이 중 ${shownNoCoord}곳은 좌표가 없어 지도에 안 보여요(학교 상세 표에는 나와요).</span>` : '');

    renderSchoolList();
    renderStarList();
    renderCompareTray();
    if (state.selectedSchool) renderDetail();
  }

  function renderSchoolList() {
    const ul = document.getElementById('school-list');
    ul.innerHTML = schools.map(s => {
      const vis = schoolVisible(s);
      const n = (aptsBySchool[s.name] || []).length;
      return `<li class="${vis ? '' : 'dim'}">
        <div class="main" data-school="${esc(s.name)}">
          <div class="title">${esc(s.name)} ${sizeTag(s)}</div>
          <div class="meta">${esc(s.region)} · 학생 ${fmtNum(s.students, '명')} · 중간 ${fmtPrice(s.price_median)} · 단지 ${n}곳</div>
        </div>
        <button class="ghost ${inCompare('school', s.name) ? 'on' : ''}" data-compare-school="${esc(s.name)}">비교</button>
      </li>`;
    }).join('');
  }

  function renderStarList() {
    const list = complexes.filter(c => state.starred.has(c.key));
    document.getElementById('star-count').textContent = list.length;
    const ul = document.getElementById('star-list');
    if (!list.length) { ul.innerHTML = '<li class="empty">아직 찜한 단지가 없어요. 지도 팝업이나 학교 상세 표의 ☆를 눌러 보세요.</li>'; return; }
    ul.innerHTML = list.map(c => `<li>
      ${starBtn(c.key)}
      <div class="main" data-complex="${esc(c.key)}">
        <div class="title">${esc(c.name)} ${c.coord ? '' : '<span class="tag nocoord">위치 미확인</span>'}</div>
        <div class="meta">${fmtPrice(c.price)} · ${fmtNum(c.households, '세대')} · ${c.built_year ?? '연도 정보 없음'} · ${esc(c.schools.map(r => r.school).join(', '))}</div>
      </div>
      <button class="ghost ${inCompare('complex', c.key) ? 'on' : ''}" data-compare-complex="${esc(c.key)}">비교</button>
    </li>`).join('');
  }

  function starBtn(key) {
    const on = state.starred.has(key);
    return `<button class="star ${on ? 'on' : ''}" data-star="${esc(key)}" aria-pressed="${on}" title="${on ? '찜 해제' : '찜하기'}">${on ? '★' : '☆'}</button>`;
  }

  // ---------- 학교 선택 / 상세 ----------
  function selectSchool(name, { fly = true } = {}) {
    state.selectedSchool = name;
    state.detailSort = 'default';
    const s = schoolByName[name];
    radiusLayer.clearLayers();
    if (s.coord) {
      const ll = [s.coord.lat, s.coord.lng];
      const outer = L.circle(ll, { radius: 1000, color: '#2756c5', weight: 1.5, dashArray: '6 6', fillOpacity: 0.04, interactive: false }).addTo(radiusLayer);
      L.circle(ll, { radius: 500, color: '#2756c5', weight: 2, fillOpacity: 0.08, interactive: false }).addTo(radiusLayer);
      L.tooltip({ permanent: true, direction: 'top', className: 'school-label', interactive: false })
        .setLatLng([s.coord.lat + 1000 / 111320, s.coord.lng]).setContent('1km').addTo(radiusLayer);
      L.tooltip({ permanent: true, direction: 'top', className: 'school-label', interactive: false })
        .setLatLng([s.coord.lat + 500 / 111320, s.coord.lng]).setContent('500m').addTo(radiusLayer);
      document.getElementById('detail').hidden = false;
      // 상세 패널에 가리지 않도록 오른쪽(모바일은 아래쪽) 여백을 두고 1km 원에 맞춤
      if (fly) {
        const panel = document.getElementById('detail');
        const mobile = window.matchMedia('(max-width: 820px)').matches;
        const pad = mobile ? [0, panel.offsetHeight] : [panel.offsetWidth, 0];
        map.flyToBounds(outer.getBounds(), { paddingTopLeft: [20, 20], paddingBottomRight: [pad[0] + 20, pad[1] + 20], duration: 0.6 });
      }
    }
    document.getElementById('detail').hidden = false;
    closeSidebarOnMobile();
    render();
  }

  function closeDetail() {
    state.selectedSchool = null;
    radiusLayer.clearLayers();
    document.getElementById('detail').hidden = true;
    render();
  }

  function renderDetail() {
    const s = schoolByName[state.selectedSchool];
    const rows = [...(aptsBySchool[s.name] || [])];
    const isAssignedList = rows.length && rows.every(r => r.assigned);
    if (state.detailSort === 'distance' || state.detailSort === 'default') rows.sort((a, b) => nullLast(a.distance_m, b.distance_m));
    if (state.detailSort === 'price') rows.sort((a, b) => nullLast(a.complex.price, b.complex.price));
    if (state.detailSort === 'price-desc') rows.sort((a, b) => nullLast(b.complex.price, a.complex.price, true));

    const note = regionNoteFor(s.region);
    const priceRange = s.price_min == null && s.price_max == null ? NA : `${fmtPrice(s.price_min)} ~ ${fmtPrice(s.price_max)}`;

    const body = document.getElementById('detail-body');
    body.innerHTML = `
      <div class="hint">${esc(s.region)}</div>
      <h2>${esc(s.name)} ${sizeTag(s)}</h2>
      <div class="addr">${esc(s.address)}${s.coord ? '' : ' · <span class="tag nocoord">좌표 없음</span>'}</div>
      <div class="stats">
        <div class="stat"><div class="k">학생 수</div><div class="v">${fmtNum(s.students)}<small>${s.students != null ? '명' : ''}</small></div></div>
        <div class="stat"><div class="k">학급당 학생</div><div class="v">${s.students_per_class ?? NA}<small>${s.students_per_class != null ? '명' : ''}</small></div></div>
        <div class="stat"><div class="k">반경 1km 중간가</div><div class="v">${fmtPrice(s.price_median)}</div></div>
      </div>
      <div class="info-line">반경 1km 실거래가 범위: ${priceRange}</div>
      ${s.note ? `<div class="note-box">${esc(s.note)}</div>` : ''}
      ${note ? `<div class="region-box"><b>${esc(note.title)}</b><ul>${note.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
      <div class="table-head">
        <h3>${isAssignedList ? '배정 단지' : '주변 단지'} <span class="hint">${rows.length}곳</span></h3>
        <div class="sort-btns">
          ${isAssignedList ? '' : sortBtn('distance', '거리순')}
          ${sortBtn('price', '가격 낮은순')}
          ${sortBtn('price-desc', '가격 높은순')}
        </div>
      </div>
      <div class="info-line">${isAssignedList
        ? '당근부동산 기준 <b>배정 단지</b> 목록이에요(거리순 아님).'
        : '학교에서 가까운 순서일 뿐, 배정 여부와는 관계없어요.'}
        흐리게 보이는 행은 현재 필터에서 빠진 단지예요.</div>
      ${rows.length ? `<table class="apts">
        <thead><tr><th></th><th>단지</th><th class="num">거리</th><th class="num">실거래가</th><th class="num">세대</th><th class="num">준공</th><th></th></tr></thead>
        <tbody>${rows.map(r => aptRow(r)).join('')}</tbody>
      </table>` : '<p class="empty">주변 단지 데이터가 없어요.</p>'}
      <div class="actions" style="margin-top:12px">
        <button class="ghost ${inCompare('school', s.name) ? 'on' : ''}" data-compare-school="${esc(s.name)}">${inCompare('school', s.name) ? '비교에서 빼기' : '이 학교 비교에 담기'}</button>
      </div>`;
  }

  function sortBtn(key, label) {
    return `<button class="ghost ${state.detailSort === key ? 'on' : ''}" data-sort="${key}">${label}</button>`;
  }

  function aptRow(r) {
    const c = r.complex;
    const pass = complexPasses(c);
    const dist = r.assigned ? '<span class="tag assigned">배정</span>' : r.distance_m != null ? `${r.distance_m}m` : NA;
    return `<tr class="${pass ? '' : 'filtered-out'}">
      <td>${starBtn(c.key)}</td>
      <td><span class="name" data-complex="${esc(c.key)}"><span class="pdot" style="background:${priceHex(c.price)}"></span>${esc(c.name)}</span>
        ${c.coord ? '' : '<span class="tag nocoord">위치 미확인</span>'}
        ${c.notes.length ? `<div class="hint">${esc(c.notes.join(' / '))}</div>` : ''}</td>
      <td class="num">${dist}</td>
      <td class="num">${fmtPrice(c.price)}</td>
      <td class="num">${fmtNum(c.households)}</td>
      <td class="num">${c.built_year ?? NA}</td>
      <td><button class="ghost ${inCompare('complex', c.key) ? 'on' : ''}" data-compare-complex="${esc(c.key)}" title="비교에 담기">비교</button></td>
    </tr>`;
  }

  // null(정보 없음)은 항상 뒤로
  function nullLast(a, b) {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return a - b;
  }

  function focusComplex(key) {
    const c = complexByKey[key];
    const m = aptMarkers[key];
    if (!c) return;
    if (!m) { toast(`${c.name}: 좌표가 없어 지도에 표시할 수 없어요.`); return; }
    if (!aptLayer.hasLayer(m)) aptLayer.addLayer(m); // 필터에서 빠졌어도 일시 표시
    flyToVisible(m.getLatLng(), Math.max(map.getZoom(), 16));
    setTimeout(() => m.openPopup(), 550);
    closeSidebarOnMobile();
  }

  // 상세 패널에 가리지 않는 위치로 이동
  function flyToVisible(ll, zoom) {
    const panel = document.getElementById('detail');
    let off = [0, 0];
    if (!panel.hidden) {
      off = window.matchMedia('(max-width: 820px)').matches ? [0, panel.offsetHeight / 2] : [panel.offsetWidth / 2, 0];
    }
    const target = map.unproject(map.project(ll, zoom).add(off), zoom);
    map.flyTo(target, zoom, { duration: 0.5 });
  }

  // ---------- 찜 ----------
  function toggleStar(key) {
    if (state.starred.has(key)) state.starred.delete(key); else state.starred.add(key);
    saveStars();
    render();
    // 열린 팝업 갱신
    const m = aptMarkers[key];
    if (m && m.isPopupOpen()) m.setPopupContent(complexPopup(complexByKey[key]));
  }

  // ---------- 비교 ----------
  function inCompare(type, id) { return state.compare.type === type && state.compare.ids.includes(id); }

  function toggleCompare(type, id) {
    const cmp = state.compare;
    if (cmp.type && cmp.type !== type && cmp.ids.length) {
      toast(`${type === 'school' ? '학교' : '단지'}끼리만 비교할 수 있어요. 비교 목록을 새로 시작했어요.`);
      cmp.ids = [];
    }
    cmp.type = type;
    if (cmp.ids.includes(id)) cmp.ids = cmp.ids.filter(x => x !== id);
    else if (cmp.ids.length >= 4) { toast('최대 4개까지 비교할 수 있어요.'); return; }
    else cmp.ids.push(id);
    if (!cmp.ids.length) cmp.type = null;
    render();
    for (const [key, m] of Object.entries(aptMarkers)) if (m.isPopupOpen()) m.setPopupContent(complexPopup(complexByKey[key]));
  }

  function renderCompareTray() {
    const { type, ids } = state.compare;
    const tray = document.getElementById('compare-tray');
    tray.hidden = !ids.length;
    if (!ids.length) return;
    const label = id => (type === 'school' ? id : complexByKey[id].name);
    document.getElementById('compare-items').innerHTML =
      `<span style="font-size:12px;opacity:.75;align-self:center">${type === 'school' ? '학교' : '단지'} ${ids.length}/4</span>` +
      ids.map(id => `<span class="chip">${esc(label(id))}<button data-compare-${type}="${esc(id)}" aria-label="빼기">×</button></span>`).join('');
    const btn = document.getElementById('compare-open');
    btn.disabled = ids.length < 2;
    btn.textContent = ids.length < 2 ? '2개 이상 고르기' : '비교하기';
  }

  function openCompare() {
    const { type, ids } = state.compare;
    if (ids.length < 2) return;
    const body = document.getElementById('compare-body');
    document.getElementById('compare-title').textContent = `${type === 'school' ? '학교' : '단지'} 비교 (${ids.length})`;
    body.innerHTML = type === 'school' ? compareSchools(ids) : compareComplexes(ids);
    document.getElementById('compare-dialog').showModal();
  }

  // 숫자 행: 최댓값/최솟값을 칠한다(higherIsBetter 가 null 이면 색칠 안 함)
  function numRow(label, values, fmt, higherIsBetter) {
    const nums = values.filter(v => v != null);
    const max = Math.max(...nums), min = Math.min(...nums);
    const distinct = nums.length >= 2 && max !== min;
    return `<tr><th>${label}</th>${values.map(v => {
      let cls = '';
      if (distinct && v != null && higherIsBetter != null) {
        if (v === (higherIsBetter ? max : min)) cls = 'hi';
        else if (v === (higherIsBetter ? min : max)) cls = 'lo';
      }
      return `<td class="${cls}">${fmt(v)}</td>`;
    }).join('')}</tr>`;
  }
  const textRow = (label, values) => `<tr><th>${label}</th>${values.map(v => `<td>${v}</td>`).join('')}</tr>`;

  function compareComplexes(keys) {
    const cs = keys.map(k => complexByKey[k]);
    return `<table class="cmp">
      <thead><tr><th></th>${cs.map(c => `<th>${starBtn(c.key)} ${esc(c.name)}</th>`).join('')}</tr></thead>
      <tbody>
        ${textRow('지역', cs.map(c => esc(c.regions.join(', '))))}
        ${numRow('최근 실거래가', cs.map(c => c.price), fmtPrice, false)}
        ${numRow('세대수', cs.map(c => c.households), v => fmtNum(v, '세대'), true)}
        ${numRow('준공연도', cs.map(c => c.built_year), v => (v == null ? NA : `${v}년`), true)}
        ${textRow('관련 학교', cs.map(c => c.schools.map(r => {
          const s = schoolByName[r.school];
          return `${esc(r.school)} ${r.assigned ? '<span class="tag assigned">배정</span>' : `${r.distance_m}m`}${s ? ` <span class="hint">(${fmtNum(s.students, '명')})</span>` : ''}`;
        }).join('<br>')))}
        ${numRow('가장 가까운 학교', cs.map(c => { const d = c.schools.map(r => r.distance_m).filter(v => v != null); return d.length ? Math.min(...d) : null; }), v => (v == null ? NA : `${v}m`), false)}
        ${textRow('비고', cs.map(c => (c.notes.length ? esc(c.notes.join(' / ')) : '-')))}
      </tbody>
    </table>
    <p class="cmp-foot">초록 = 상대적으로 유리(가격 낮음·세대수 많음·준공 최근·학교 가까움), 빨강 = 반대. 실거래가는 평형 무관 최근 1건이라 참고용이에요.</p>`;
  }

  function compareSchools(names) {
    const ss = names.map(n => schoolByName[n]);
    const aptStats = s => {
      const list = aptsBySchool[s.name] || [];
      const prices = list.map(r => r.complex.price).filter(v => v != null);
      return { count: list.length, minPrice: prices.length ? Math.min(...prices) : null };
    };
    return `<table class="cmp">
      <thead><tr><th></th>${ss.map(s => `<th>${esc(s.name)} ${sizeTag(s)}</th>`).join('')}</tr></thead>
      <tbody>
        ${textRow('지역', ss.map(s => esc(s.region)))}
        ${numRow('학생 수', ss.map(s => s.students), v => fmtNum(v, '명'), null)}
        ${numRow('학급당 학생', ss.map(s => s.students_per_class), v => (v == null ? NA : `${v}명`), false)}
        ${numRow('1km 중간가', ss.map(s => s.price_median), fmtPrice, false)}
        ${numRow('1km 최저가', ss.map(s => s.price_min), fmtPrice, false)}
        ${numRow('1km 최고가', ss.map(s => s.price_max), fmtPrice, null)}
        ${numRow('조사된 단지 수', ss.map(s => aptStats(s).count), v => `${v}곳`, null)}
        ${numRow('조사 단지 최저 실거래', ss.map(s => aptStats(s).minPrice), fmtPrice, false)}
        ${textRow('특징', ss.map(s => esc(s.note) || '-'))}
        ${textRow('지역 메모', ss.map(s => { const n = regionNoteFor(s.region); return n ? n.points.map(esc).join('<br>') : '-'; }))}
      </tbody>
    </table>
    <p class="cmp-foot">초록 = 상대적으로 유리(학급당 학생 적음·가격 낮음), 빨강 = 반대. 학생 수는 선호가 갈려 색칠하지 않았어요.</p>`;
  }

  // ---------- 지역 안내 / 필터 UI ----------
  function buildRegionFilter() {
    const el = document.getElementById('region-filter');
    el.innerHTML = REGION_GROUPS.map((g, i) => `
      <div class="city">
        <label class="check"><input type="checkbox" data-city="${i}" checked> ${g.city}</label>
        <div class="dongs">${g.regions.map(r => `<label class="check"><input type="checkbox" data-region="${esc(r)}" checked> ${esc(r.split(' ')[1])}</label>`).join('')}</div>
      </div>`).join('');
    el.addEventListener('change', e => {
      const t = e.target;
      if (t.dataset.city != null) {
        for (const r of REGION_GROUPS[t.dataset.city].regions) t.checked ? state.regions.add(r) : state.regions.delete(r);
      } else if (t.dataset.region) {
        t.checked ? state.regions.add(t.dataset.region) : state.regions.delete(t.dataset.region);
      }
      syncRegionChecks();
      render();
    });
  }

  function syncRegionChecks() {
    document.querySelectorAll('[data-region]').forEach(cb => { cb.checked = state.regions.has(cb.dataset.region); });
    document.querySelectorAll('[data-city]').forEach(cb => {
      const rs = REGION_GROUPS[cb.dataset.city].regions;
      const n = rs.filter(r => state.regions.has(r)).length;
      cb.checked = n === rs.length;
      cb.indeterminate = n > 0 && n < rs.length;
    });
  }

  function buildRegionNotes() {
    document.getElementById('region-notes').innerHTML = REGION_NOTES.map(n => `
      <h3>${esc(n.title)}</h3>
      <div class="schools">${schools.filter(s => n.regions.includes(s.region)).map(s => esc(s.name)).join(' · ')}</div>
      <ul>${n.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`).join('') +
      `<h3>수지 신봉동</h3><div class="schools">${schools.filter(s => s.region === '수지 신봉동').map(s => esc(s.name)).join(' · ')}</div>
       <ul><li>${esc(schoolByName['홍천초']?.note || '')}</li></ul>`;
  }

  function buildLegend() {
    document.getElementById('legend').innerHTML =
      `<div><span class="sq"></span> 초등학교</div>` +
      PRICE_BANDS.map(b => `<div><span class="dot" style="background:${b.hex}"></span> ${b.label}</div>`).join('') +
      `<div><span class="dot" style="background:${UNKNOWN_HEX}"></span> 가격 정보 없음</div>` +
      `<div><span class="dot" style="background:#fff;box-shadow:0 0 0 2px #f0a500"></span> 찜한 단지</div>`;
  }

  function bindFilters() {
    const pMin = document.getElementById('price-min');
    const pMax = document.getElementById('price-max');
    const updatePrice = e => {
      let a = Number(pMin.value), b = Number(pMax.value);
      if (a > b) { if (e.target === pMin) a = b; else b = a; pMin.value = a; pMax.value = b; }
      state.priceMin = a; state.priceMax = b;
      document.getElementById('price-label').textContent = `${a} ~ ${b >= 35 ? '35억 이상' : b + '억'}`;
      if (b >= 35) state.priceMax = Infinity;
      render();
    };
    pMin.addEventListener('input', updatePrice);
    pMax.addEventListener('input', updatePrice);
    document.getElementById('built-filter').addEventListener('change', e => { state.builtFrom = Number(e.target.value); render(); });
    document.getElementById('households-filter').addEventListener('change', e => { state.minHouseholds = Number(e.target.value); render(); });
    document.querySelectorAll('input[name=size]').forEach(cb => cb.addEventListener('change', () => {
      state.sizes = new Set([...document.querySelectorAll('input[name=size]:checked')].map(x => x.value));
      render();
    }));
    document.getElementById('include-unknown').addEventListener('change', e => { state.includeUnknown = e.target.checked; render(); });
    document.getElementById('only-stars').addEventListener('change', e => { state.onlyStars = e.target.checked; render(); });
    document.getElementById('reset-filters').addEventListener('click', () => {
      state.regions = new Set(allRegions); syncRegionChecks();
      pMin.value = 0; pMax.value = 35; state.priceMin = 0; state.priceMax = Infinity;
      document.getElementById('price-label').textContent = '0 ~ 35억 이상';
      document.getElementById('built-filter').value = '0'; state.builtFrom = 0;
      document.getElementById('households-filter').value = '0'; state.minHouseholds = 0;
      document.querySelectorAll('input[name=size]').forEach(cb => { cb.checked = true; });
      state.sizes = new Set(['small', 'medium', 'large']);
      document.getElementById('include-unknown').checked = true; state.includeUnknown = true;
      document.getElementById('only-stars').checked = false; state.onlyStars = false;
      render();
    });
  }

  // ---------- 공용 이벤트 위임 ----------
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-star],[data-compare-complex],[data-compare-school],[data-school],[data-complex],[data-sort],[data-tab]');
    if (!t) return;
    if (t.dataset.star) { e.preventDefault(); e.stopPropagation(); toggleStar(t.dataset.star); return; }
    if (t.dataset.compareComplex) { e.preventDefault(); toggleCompare('complex', t.dataset.compareComplex); return; }
    if (t.dataset.compareSchool) { e.preventDefault(); toggleCompare('school', t.dataset.compareSchool); return; }
    if (t.dataset.sort) { state.detailSort = state.detailSort === t.dataset.sort ? 'default' : t.dataset.sort; renderDetail(); return; }
    if (t.dataset.tab) {
      document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b === t));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === t.dataset.tab));
      return;
    }
    if (t.dataset.complex) { focusComplex(t.dataset.complex); return; }
    if (t.dataset.school && !t.classList.contains('school-marker')) { e.preventDefault(); map.closePopup(); selectSchool(t.dataset.school); }
  });

  document.getElementById('detail-close').addEventListener('click', closeDetail);
  document.getElementById('compare-open').addEventListener('click', openCompare);
  document.getElementById('compare-clear').addEventListener('click', () => { state.compare = { type: null, ids: [] }; render(); });
  const dlg = document.getElementById('compare-dialog');
  document.getElementById('compare-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('close', render);

  const sidebar = document.getElementById('sidebar');
  const sbToggle = document.getElementById('sidebar-toggle');
  sbToggle.addEventListener('click', () => {
    const open = sidebar.classList.toggle('open');
    sbToggle.setAttribute('aria-expanded', open);
    sbToggle.textContent = open ? '지도 보기' : '필터·목록';
  });
  function closeSidebarOnMobile() {
    if (sidebar.classList.contains('open')) { sidebar.classList.remove('open'); sbToggle.textContent = '필터·목록'; sbToggle.setAttribute('aria-expanded', 'false'); }
  }

  let toastTimer;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ---------- 시작 ----------
  document.getElementById('complex-count').textContent = complexes.length;
  state.priceMax = Infinity;
  document.getElementById('price-label').textContent = '0 ~ 35억 이상';
  buildRegionFilter();
  buildRegionNotes();
  buildLegend();
  bindFilters();
  render();

  const withCoord = [...schools.map(s => s.coord), ...complexes.map(c => c.coord)].filter(Boolean);
  if (withCoord.length) map.fitBounds(L.latLngBounds(withCoord.map(c => [c.lat, c.lng])), { padding: [30, 30] });
  const missingS = schools.filter(s => !s.coord).length, missingC = complexes.filter(c => !c.coord).length;
  if (missingS || missingC) {
    const w = document.getElementById('geo-warning');
    w.hidden = false;
    w.innerHTML = !DATA.geocoded_at
      ? '좌표 데이터가 아직 없어요. <code>node scripts/geocode.mjs</code> 를 실행하면 지도에 마커가 표시됩니다. (목록·상세·비교는 지금도 사용 가능)'
      : `${[missingS && `학교 ${missingS}곳`, missingC && `단지 ${missingC}곳`].filter(Boolean).join(' · ')}은 위치를 확인하지 못해 지도에 표시되지 않아요(학교 상세 표에는 나와요).`;
  }
})();
