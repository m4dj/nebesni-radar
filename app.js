(() => {
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const EARTH_RADIUS_KM = 6371.0;
  const AU_KM = 149597870.7;
  const LIGHT_DAY_KM = 25902068371;
  const CACHE_MAX_AGE_MS = 2 * 60 * 60 * 1000;
  const STARLINK_PHOTO = 'File:Starlink_Mission_(47926144123).jpg';

  const state = {
    lat: 46.0569,
    lon: 14.5058,
    altKm: 0.3,
    placeName: 'Ljubljana',
    filterMode: 'all',
    layers: { stations: true, sat: true, starlink: true, debris: true },
    showStars: true,
    panelOpen: true,
    activeTab: 'object',
    highlightedEventId: null,
    skyMirror: true,
    compassOn: false,
    compassHeading: 0,
    hasAbsoluteOrientation: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    issPingOn: false,
    issAboveNotified: false,
    issSat: null,
    issNextPass: null,
    simSpeed: 1,
    simStartRealMs: 0,
    simStartSimMs: 0,
    lastRefreshTs: null,
    usedStaleBackup: false,
    isRefreshing: false,
    satellites: [],
    livePositions: [],
    starlinkSummary: null,
    starlinkAllRecords: null,
    starlinkTotalCount: null,
    launchesCache: null,
    neoCache: null,
    solarCache: null,
    telescopeId: 'jwst',
    telescopeOffset: 0,
    telescopeCache: new Map(),
    voyagerFactIdx: Math.floor(Math.random() * 10),
    solarFactIdx: Math.floor(Math.random() * 8),
    moonFactIdx: Math.floor(Math.random() * 8),
    selectedId: null,
    hoveredId: null,
    selectedTrail: [],
    photoCache: new Map(),
    passesCache: new Map(),
    sweepAngle: 0,
    computeTimer: null,
    lastListRefreshMs: 0
  };

  window.addEventListener('error', (ev) => {
    const sc = document.getElementById('sideContent');
    if (sc && !state.satellites.length) {
      sc.innerHTML = `<div class="info-block" style="border-color:var(--danger); color:var(--danger);">Napaka: ${ev.message}</div>`;
    }
  });

  function getSimNow() {
    if (state.simSpeed === 1) return new Date();
    return new Date(state.simStartSimMs + (Date.now() - state.simStartRealMs) * state.simSpeed);
  }

  // === 1. KOLEDAR (.ICS) ===
  function toIcsUtc(date) {
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  function downloadIcsEvent(title, startDate, endDate, description, filename) {
    const uid = `orbital-${Date.now()}-${Math.random().toString(36).slice(2)}@orbital-watch`;
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orbital Watch v3.0//SL',
      'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${toIcsUtc(new Date())}`,
      `DTSTART:${toIcsUtc(startDate)}`, `DTEND:${toIcsUtc(endDate)}`,
      `SUMMARY:${title}`, `DESCRIPTION:${description.replace(/\n/g, '\\n')}`,
      'BEGIN:VALARM', 'TRIGGER:-PT5M', 'ACTION:DISPLAY', `DESCRIPTION:Čez 5 min: ${title}`, 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  // === 2. OZVEZDJA (TIER 1 = OSNOVNA, TIER 2 = DODATNA KO SO SATELITI IZKLOPLJENI) ===
  const CONSTELLATIONS = [
    {
      name: 'Veliki voz', tier: 1,
      stars: [
        { ra: 11.062, dec: 61.75, mag: 1.8 }, { ra: 11.031, dec: 56.38, mag: 2.4 },
        { ra: 11.897, dec: 53.69, mag: 2.4 }, { ra: 12.257, dec: 57.03, mag: 3.3 },
        { ra: 12.900, dec: 55.96, mag: 1.8 }, { ra: 13.399, dec: 54.93, mag: 2.2 },
        { ra: 13.792, dec: 49.31, mag: 1.9 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,0],[3,4],[4,5],[5,6]]
    },
    {
      name: 'Mali voz', tier: 1,
      stars: [
        { ra: 2.530, dec: 89.26, mag: 2.0, label: '★ Severnica' },
        { ra: 17.537, dec: 86.59, mag: 4.3 }, { ra: 16.766, dec: 82.04, mag: 4.2 },
        { ra: 15.734, dec: 77.79, mag: 4.3 }, { ra: 14.845, dec: 74.16, mag: 2.1 },
        { ra: 15.345, dec: 71.83, mag: 3.0 }, { ra: 16.292, dec: 75.75, mag: 4.9 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,3]]
    },
    {
      name: 'Kasiopeja', tier: 1,
      stars: [
        { ra: 0.153, dec: 59.15, mag: 2.3 }, { ra: 0.675, dec: 56.54, mag: 2.2 },
        { ra: 0.945, dec: 60.72, mag: 2.2 }, { ra: 1.430, dec: 60.24, mag: 2.7 },
        { ra: 1.907, dec: 63.67, mag: 3.4 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4]]
    },
    {
      name: 'Orion', tier: 1,
      stars: [
        { ra: 5.920, dec: 7.41, mag: 0.5, label: 'Betelgeza' },
        { ra: 5.419, dec: 6.35, mag: 1.6 },
        { ra: 5.533, dec: -0.30, mag: 1.4, belt: true },
        { ra: 5.603, dec: -1.20, mag: 1.2, belt: true, label: 'Orionov pas (3 v vrsti)' },
        { ra: 5.679, dec: -1.94, mag: 1.3, belt: true },
        { ra: 5.796, dec: -9.67, mag: 2.1 },
        { ra: 5.242, dec: -8.20, mag: 0.2, label: 'Rigel' }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,0],[2,6],[6,5],[5,4]]
    },
    // TIER 2 (prikažejo se, ko izklopiš vse satelite in gledaš samo Ozvezdja!)
    {
      name: 'Labod', tier: 2,
      stars: [
        { ra: 20.690, dec: 45.28, mag: 1.2, label: 'Deneb' },
        { ra: 20.370, dec: 40.26, mag: 2.2 }, { ra: 19.512, dec: 27.96, mag: 3.1 },
        { ra: 19.750, dec: 45.13, mag: 2.9 }, { ra: 20.770, dec: 33.97, mag: 2.5 }
      ],
      lines: [[0,1],[1,2],[3,1],[1,4]]
    },
    {
      name: 'Lev', tier: 2,
      stars: [
        { ra: 10.140, dec: 11.97, mag: 1.4, label: 'Regul' },
        { ra: 10.122, dec: 16.76, mag: 3.5 }, { ra: 10.333, dec: 19.84, mag: 2.2 },
        { ra: 10.278, dec: 23.42, mag: 3.4 }, { ra: 9.880, dec: 26.01, mag: 3.9 },
        { ra: 9.764, dec: 23.77, mag: 3.0 }, { ra: 11.235, dec: 20.52, mag: 2.6 },
        { ra: 11.237, dec: 15.43, mag: 3.3 }, { ra: 11.818, dec: 14.57, mag: 2.1 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,5],[2,6],[6,8],[8,7],[7,0],[6,7]]
    },
    {
      name: 'Dvojčka', tier: 2,
      stars: [
        { ra: 7.577, dec: 31.89, mag: 1.6, label: 'Kastor' },
        { ra: 7.755, dec: 28.03, mag: 1.1, label: 'Poluks' },
        { ra: 7.335, dec: 21.98, mag: 3.5 }, { ra: 6.629, dec: 16.40, mag: 1.9 },
        { ra: 6.383, dec: 22.51, mag: 2.9 }, { ra: 6.732, dec: 25.13, mag: 3.0 }
      ],
      lines: [[0,1],[1,2],[2,3],[0,5],[5,4]]
    },
    {
      name: 'Bik', tier: 2,
      stars: [
        { ra: 4.599, dec: 16.51, mag: 0.9, label: 'Aldebaran' },
        { ra: 4.477, dec: 15.96, mag: 3.4 }, { ra: 4.330, dec: 15.63, mag: 3.6 },
        { ra: 4.478, dec: 19.18, mag: 3.5 }, { ra: 5.627, dec: 21.14, mag: 3.0 },
        { ra: 5.438, dec: 28.61, mag: 1.7 },
        { ra: 3.791, dec: 24.11, mag: 2.8, label: 'Plejade' }
      ],
      lines: [[0,1],[1,2],[2,3],[3,5],[0,4]]
    },
    {
      name: 'Voznik', tier: 2,
      stars: [
        { ra: 5.278, dec: 46.00, mag: 0.1, label: 'Kapela' },
        { ra: 5.992, dec: 44.95, mag: 1.9 }, { ra: 5.995, dec: 37.21, mag: 2.6 },
        { ra: 5.438, dec: 28.61, mag: 1.7 }, { ra: 4.950, dec: 33.17, mag: 2.7 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,0]]
    },
    {
      name: 'Veliki pes', tier: 2,
      stars: [
        { ra: 6.752, dec: -16.71, mag: -1.4, label: '★ Sirij' },
        { ra: 6.378, dec: -17.96, mag: 2.0 }, { ra: 6.977, dec: -28.97, mag: 1.5 },
        { ra: 7.140, dec: -26.39, mag: 1.8 }, { ra: 7.402, dec: -29.30, mag: 2.4 }
      ],
      lines: [[0,1],[0,3],[3,2],[3,4]]
    }
  ];

  const GUIDE_STARS = [
    { name: '★ Sirij', ra: 6.752, dec: -16.71 },
    { name: '★ Vega', ra: 18.616, dec: 38.78 },
    { name: '★ Kapela', ra: 5.278, dec: 46.00 },
    { name: '★ Arktur', ra: 14.261, dec: 19.18 }
  ];

  function raDecToHorizontal(raHours, decDeg, gmstRad, latDeg, lonDeg) {
    const lst = gmstRad + lonDeg * DEG2RAD, ha = lst - raHours * 15 * DEG2RAD;
    const dec = decDeg * DEG2RAD, lat = latDeg * DEG2RAD;
    const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
    const elevDeg = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD2DEG;
    const y = -Math.sin(ha) * Math.cos(dec);
    const x = Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(ha);
    return { azDeg: ((Math.atan2(y, x) * RAD2DEG) % 360 + 360) % 360, elevDeg };
  }

  // === 3. SONČNI INDIKATOR ===
  function calcSunZenithTime(date, lat, lon, isMorning, zenithDeg = 90.833) {
    const startOfYear = new Date(date.getFullYear(), 0, 0);
    const N = Math.floor((date - startOfYear) / 86400000);
    const lngHour = lon / 15;
    const t = N + ((isMorning ? 6 : 18) - lngHour) / 24;
    const M = (0.9856 * t) - 3.289;
    let L = M + (1.916 * Math.sin(M * DEG2RAD)) + (0.020 * Math.sin(2 * M * DEG2RAD)) + 282.634;
    L = ((L % 360) + 360) % 360;
    let RA = Math.atan(0.91764 * Math.tan(L * DEG2RAD)) * RAD2DEG;
    RA = ((RA % 360) + 360) % 360;
    RA += (Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90);
    RA /= 15;
    const sinDec = 0.39782 * Math.sin(L * DEG2RAD);
    const cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(zenithDeg * DEG2RAD) - (sinDec * Math.sin(lat * DEG2RAD))) / (cosDec * Math.cos(lat * DEG2RAD));
    if (cosH > 1 || cosH < -1) return null;
    let H = isMorning ? (360 - Math.acos(cosH) * RAD2DEG) : (Math.acos(cosH) * RAD2DEG);
    H /= 15;
    const T = H + RA - (0.06571 * t) - 6.622;
    const UT = ((T - lngHour) % 24 + 24) % 24;
    const utcDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0));
    utcDate.setUTCMinutes(Math.round(UT * 60));
    return utcDate;
  }

  function drawSunArcWidget(now, sunElevDeg) {
    const rise = calcSunZenithTime(now, state.lat, state.lon, true, 90.833);
    const set = calcSunZenithTime(now, state.lat, state.lon, false, 90.833);
    const satDusk = calcSunZenithTime(now, state.lat, state.lon, false, 95.5);
    const darkNightStart = calcSunZenithTime(now, state.lat, state.lon, false, 102.0);
    const morningRef = now.getHours() >= 12 ? new Date(now.getTime() + 86400000) : now;
    const darkNightEnd = calcSunZenithTime(morningRef, state.lat, state.lon, true, 102.0);

    document.getElementById('sunriseTime').textContent = rise ? formatTime(rise) : '--:--';
    document.getElementById('sunsetTime').textContent = set ? formatTime(set) : '--:--';

    const titleIcon = document.getElementById('sunTitleIcon');
    if (titleIcon) titleIcon.textContent = sunElevDeg > 0 ? '☀️' : (sunElevDeg > -12 ? '🌆' : '🌙');

    const sunEl = document.getElementById('sunStatus');
    if (sunElevDeg > 0) {
      const satTxt = satDusk ? `✨ Sateliti od <strong>${formatTime(satDusk)}</strong>` : '';
      const darkTxt = darkNightStart ? ` · 🌃 Temna noč od <strong>${formatTime(darkNightStart)}</strong>` : '';
      sunEl.innerHTML = `☀️ Dan · ${satTxt}${darkTxt}`;
    } else if (sunElevDeg >= -4) {
      const satTxt = satDusk ? `✨ Sateliti od <strong>${formatTime(satDusk)}</strong>` : '';
      const darkTxt = darkNightStart ? ` · 🌃 Temna noč od <strong>${formatTime(darkNightStart)}</strong>` : '';
      sunEl.innerHTML = `🌅 Zgodnji mrak · ${satTxt}${darkTxt}`;
    } else if (sunElevDeg >= -12) {
      const darkTxt = darkNightStart ? `🌃 Temna noč nastopi ob <strong>${formatTime(darkNightStart)}</strong>` : '';
      sunEl.innerHTML = `🌆 Idealen mrak za satelite! · ${darkTxt}`;
    } else {
      const endTxt = darkNightEnd ? ` (traja do <strong>${formatTime(darkNightEnd)}</strong>)` : '';
      sunEl.innerHTML = `🌃 <strong>Temna noč</strong> – odlično za zvezde in ozvezdja${endTxt}`;
    }

    const c = document.getElementById('sunArcCanvas');
    if (!c) return;
    const ctx = c.getContext('2d'), w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2, cy = h - 7;
    const r = Math.max(22, Math.min(w * 0.34, h - 13));
    const pad = Math.min(20, (w - r * 2) / 2);
    const hGrad = ctx.createLinearGradient(cx - r - pad, cy, cx + r + pad, cy);
    hGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    hGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.55)');
    hGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.strokeStyle = hGrad; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx - r - pad, cy); ctx.lineTo(cx + r + pad, cy); ctx.stroke();

    // Osnovni črtkani lok (celotna pot med vzhodom in zahodom)
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 0, false); ctx.stroke();
    ctx.restore();

    let isDay = false, progress = 0.5;
    if (rise && set) {
      const nowMs = now.getTime(), riseMs = rise.getTime(), setMs = set.getTime();
      if (nowMs >= riseMs && nowMs <= setMs) {
        isDay = true;
        progress = Math.max(0, Math.min(1, (nowMs - riseMs) / (setMs - riseMs)));
      } else if (nowMs > setMs) {
        const nextRise = calcSunZenithTime(new Date(nowMs + 86400000), state.lat, state.lon, true, 90.833);
        const endMs = nextRise ? nextRise.getTime() : setMs + 12 * 3600000;
        progress = Math.max(0, Math.min(1, (nowMs - setMs) / Math.max(1, endMs - setMs)));
      } else {
        const prevSet = calcSunZenithTime(new Date(nowMs - 86400000), state.lat, state.lon, false, 90.833);
        const startMs = prevSet ? prevSet.getTime() : riseMs - 12 * 3600000;
        progress = Math.max(0, Math.min(1, (nowMs - startMs) / Math.max(1, riseMs - startMs)));
      }
    }

    const activeAngle = Math.PI + progress * Math.PI;

    // Izpolnjen del loka do trenutnega položaja
    if (isDay) {
      const arcGrad = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
      arcGrad.addColorStop(0, 'rgba(251, 146, 60, 0.65)');
      arcGrad.addColorStop(1, 'rgba(251, 191, 36, 0.98)');
      ctx.strokeStyle = arcGrad; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, activeAngle, false); ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, activeAngle, false); ctx.stroke();
    }

    // Točki vzhoda in zahoda na obzorju
    ctx.fillStyle = '#fb923c';
    ctx.beginPath(); ctx.arc(cx - r, cy, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + r, cy, 2.6, 0, Math.PI * 2); ctx.fill();

    const px = cx + r * Math.cos(activeAngle);
    const py = cy + r * Math.sin(activeAngle);

    // Navpična črtica od trenutnega položaja do obzorja za lažjo orientacijo
    ctx.save();
    ctx.setLineDash([2, 2]);
    ctx.strokeStyle = isDay ? 'rgba(254, 240, 138, 0.4)' : 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, cy); ctx.stroke();
    ctx.restore();

    if (isDay) {
      const glow = ctx.createRadialGradient(px, py, 1, px, py, 11);
      glow.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
      glow.addColorStop(0.5, 'rgba(251, 191, 36, 0.45)');
      glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(px, py, 11, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fde047'; ctx.lineWidth = 1.1;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(px + Math.cos(a) * 5, py + Math.sin(a) * 5);
        ctx.lineTo(px + Math.cos(a) * 7.2, py + Math.sin(a) * 7.2);
        ctx.stroke();
      }
      ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.arc(px, py, 3.8, 0, Math.PI * 2); ctx.fill();
    } else {
      const mGlow = ctx.createRadialGradient(px, py, 1, px, py, 10);
      mGlow.addColorStop(0, 'rgba(56, 189, 248, 0.48)');
      mGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = mGlow; ctx.beginPath(); ctx.arc(px, py, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e0f2fe'; ctx.beginPath(); ctx.arc(px, py, 4.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0b1322'; ctx.beginPath(); ctx.arc(px + 1.9, py - 1.1, 3.8, 0, Math.PI * 2); ctx.fill();
    }
  }

  // === 4. ZANIMIVOSTI ===
  const VOYAGER_FACTS = [
    { q: 'Kaj Voyager 1 nosi za vesoljce na svoji "Zlati plošči"?', a: 'Pozdrave v 55 jezikih (tudi glasbo Bacha, Mozarta in Chucka Berryja), zvoke kitov, dežja, otroškega smeha ter zemljevid, kako najti Zemljo!' },
    { q: 'Zakaj ima Voyager 1 ugasnjeno kamero?', a: 'Da prihrani dragoceno elektriko! Njegova zadnja slika je bila slavna "Bleda modra pika" leta 1990 – fotografija Zemlje z razdalje 6 milijard km.' },
    { q: 'Kaj poganja Voyagerja 1, ko je tako daleč od Sonca?', a: 'Sonce je tam le kot majhna zvezda, zato sončne celice ne bi delovale. Poganjata ga majhni jedrski bateriji iz plutonija, ki počasi izgubljata moč.' },
    { q: 'Kako močan je njegov radijski oddajnik?', a: 'Ima le okrog 23 vatov moči – približno toliko kot žarnica v hladilniku! Kljub temu ga ogromne antene na Zemlji slišijo z razdalje več kot 25 milijard km.' },
    { q: 'Kaj se je zgodilo novembra 2026?', a: 'Voyager 1 je postal prvi človeški izdelek, ki je dosegel razdaljo 1 svetlobnega dneva od Zemlje – signal z njega potuje k nam polnih 24 ur!' },
    { q: 'Kaj je Heliopavza, ki jo je prečkal?', a: 'To je meja sončnega vetra – točka na razdalji 121 AU, kjer je Voyager 1 zares zapustil zaščitni mehurček našega Sonca in vstopil v medzvezdni prostor.' },
    { q: 'Katero veliko odkritje je naredil pri Jupitru?', a: 'Leta 1979 je na Jupitrovi luni Io odkril prve delujoče vulkane izven Zemlje – to je spremenilo naše razumevanje osončja!' },
    { q: 'Kako hitro bi letelo potniško letalo do tja?', a: 'Potniško letalo pri 900 km/h bi za pot do mesta, kjer je zdaj Voyager 1, potrebovalo več kot 3.200 let neprekinjenega leta!' },
    { q: 'Kaj bo naslednja stvar, ki jo bo srečal?', a: 'Približno čez 300 let bo vstopil v Oortov oblak (velikanski oblak ledenih kometov okrog Osončja), za prehod skozenj pa bo potreboval 30.000 let.' },
    { q: 'Zakaj so leta 1977 izstrelili dva Voyagerja (1 in 2)?', a: 'Ker so bili Jupiter, Saturn, Uran in Neptun poravnani v redkem položaju, ki se zgodi le enkrat na 176 let – to je omogočilo "vesoljsko fračo" od planeta do planeta.' }
  ];

  const SOLAR_FACTS = [
    { q: 'Zakaj na nebu včasih nastane čarobni severni sij (aurora)?', a: 'Ko sončni izbruh pošlje proti Zemlji oblak nabitih delcev, jih naše magnetno polje usmeri proti polom, tam pa trčijo v zrak in zasijejo zeleno, vijolično ali rdeče!' },
    { q: 'Koliko Zemelj bi spravili v eno samo Sonce?', a: 'Sonce je tako ogromno, da bi v njegovo notranjost spravili približno 1,3 milijona planetov velikosti Zemlje!' },
    { q: 'Ali nas sončni izbruh lahko opeče?', a: 'Ne! Naše ozračje in magnetni ščit Zemlje nas popolnoma zavarujeta. Močni izbruhi lahko zmotijo le satelite, GPS ali radijske zveze.' },
    { q: 'Koliko časa potuje svetloba izbruha do Zemlje?', a: 'Svetloba in rentgenski žarki izbruha (solar flare) priletijo v 8 minutah in 20 sekundah. Oblak plazme (CME), ki sproži severni sij, pa potuje 1 do 3 dni!' },
    { q: 'Kakšne barve je Sonce v resnici?', a: 'Če bi ga pogledali iz vesoljske postaje ISS, je Sonce snežno belo! Rumeno ali oranžno se nam zdi le zato, ker Zemljina atmosfera razprši modro svetlobo.' },
    { q: 'Kaj so temne "sončne pege"?', a: 'To so nekoliko hladnejša območja na Soncu, kjer so magnetne silnice močno zavozlane kot gumica. Prav tam se najpogosteje zgodijo sončni izbruhi!' },
    { q: 'Kako vroča je atmosfera Sonca v primerjavi z njegovim površjem?', a: 'Velika vesoljska uganka: površje Sonca ima ~5.500 °C, zunanja atmosfera (korona) okrog njega pa je še bolj vroča – kar več milijonov stopinj!' },
    { q: 'Kaj pomenijo črke A, B, C, M, X pri izbruhih?', a: 'To je lestvica moči: A in B sta šibka, C je majhen, M je srednji, X pa najmočnejši! Vsaka naslednja črka je kar 10-krat močnejša od prejšnje.' }
  ];

  const MOON_FACTS = [
    { q: 'Zakaj z Zemlje vedno vidimo isto stran Lune?', a: 'Ker se Luna zavrti okrog svoje osi v natanko istem času, kot obkroži Zemljo (27,3 dni). Temu pravimo sinhrono vrtenje – njeno "temno" stran so prvič slikala šele vesoljska plovila!' },
    { q: 'Zakaj bodo stopinje astronavtov na Luni ostale milijone let?', a: 'Na Luni ni zraka, vetra niti dežja, ki bi jih izbrisali! Sledi škornjev Neila Armstronga iz leta 1969 so še danes popolnoma nedotaknjene.' },
    { q: 'Koliko visoko bi lahko skočil na Luni?', a: 'Lunina težnost je kar 6-krat šibkejša od Zemljine! Če na Zemlji tehtaš 36 kg, bi na Luni tehtal le 6 kg in skočil 6-krat višje.' },
    { q: 'Ali se Luna počasi oddaljuje od nas?', a: 'Da! Vsako leto se od Zemlje oddalji za približno 3,8 centimetra – približno toliko, kot zrastejo tvoji nohti v enem letu!' },
    { q: 'Kako so znanstveniki izmerili razdaljo do Lune na milimeter natančno?', a: 'Astronavti odprav Apollo so na Luni pustili posebna ogledala. Z Zemlje vanje posvetijo z laserjem in izmerijo čas (~2,5 sekunde), da žarek prileti tja in nazaj.' },
    { q: 'Kaj sploh je "Superluna"?', a: 'Ker potuje Luna po rahlo podolgovatem krogu, je včasih bližje (~356.500 km) in včasih dlje (~406.700 km). Če je polna luna prav takrat, ko je najbližje, je videti do 14 % večja in 30 % svetlejša!' },
    { q: 'Zakaj se med popolnim Luninim mrkom Luna obarva rdeče?', a: 'Zemlja takrat zakrije Sonce, a nekaj sončne svetlobe se ukrivi skozi naše ozračje – tako kot ob rdečem sončnem zahodu – in obarva Luno bakreno rdeče ("Krvava luna").' },
    { q: 'Kakšna je temperatura na Luni?', a: 'Ker nima atmosfere kot odeje, je tam ekstremno: podnevi na soncu je kar +120 °C, ponoči v senci pa pade na ledenih −130 °C!' }
  ];

  // === 5. LUNA IN DOGODKI V NASLEDNJIH 24 URAH ===
  function getMoonPhaseInfo(date) {
    const refNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0), synodic = 29.530588853;
    const age = (((date.getTime() - refNewMoon) / 86400000 % synodic) + synodic) % synodic;
    const frac = age / synodic;
    const illum = Math.round((1 - Math.cos(frac * 2 * Math.PI)) / 2 * 100);
    let emoji = '🌑', name = 'Mlaj (temno nebo!)', shortName = 'Mlaj';
    if (frac >= 0.05 && frac < 0.22) { emoji = '🌒'; name = 'Rastoči krajec'; shortName = 'Rastoči krajec'; }
    else if (frac < 0.28) { emoji = '🌓'; name = 'Prvi krajec'; shortName = 'Prvi krajec'; }
    else if (frac < 0.46) { emoji = '🌔'; name = 'Rastoča luna'; shortName = 'Rastoča luna'; }
    else if (frac < 0.54) { emoji = '🌕'; name = 'Polna luna'; shortName = 'Polna luna'; }
    else if (frac < 0.72) { emoji = '🌖'; name = 'Padajoča luna'; shortName = 'Padajoča luna'; }
    else if (frac < 0.78) { emoji = '🌗'; name = 'Zadnji krajec'; shortName = 'Zadnji krajec'; }
    else if (frac < 0.95) { emoji = '🌘'; name = 'Padajoči krajec'; shortName = 'Padajoči krajec'; }
    return { emoji, name, shortName, illum, ageDays: age, frac };
  }

  function getMoonDistanceKm(date) {
    const jd = date.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
    const Mm = (134.963 + 13.064993 * n) * DEG2RAD, D = (297.850 + 12.190749 * n) * DEG2RAD;
    return 385000.56 - 20905.355 * Math.cos(Mm) - 3699.111 * Math.cos(2 * D - Mm) - 2955.968 * Math.cos(2 * D) - 569.925 * Math.cos(2 * Mm);
  }

  function getNextFullMoon(now) {
    const refFullMs = Date.UTC(2026, 11, 24, 1, 28, 0), synMs = 29.530588853 * 86400000;
    let t = refFullMs;
    while (t > now.getTime() + synMs) t -= synMs;
    while (t <= now.getTime()) t += synMs;
    return new Date(t);
  }

  const ASTRONOMICAL_EVENTS = [
    { id: 'geminids-2026', title: '🌠 Meteorski dež Geminidi (vrhunec!)', start: '2026-12-13T21:00:00', end: '2026-12-14T04:00:00', dateLabel: '13.–14. december 2026 (po 21. uri)', where: 'Ozvezdje Dvojčkov (vzhod/jugovzhod).', desc: 'Najmočnejši meteorski dež leta! Luna bo ozek krajec – idealno temno nebo za desetine utrinkov na uro.' },
    { id: 'ursids-2026', title: '❄️ Meteorski dež Urzidi', start: '2026-12-22T22:00:00', end: '2026-12-23T03:00:00', dateLabel: '22.–23. december 2026', where: 'Okrog Malega voza (proti severu).', desc: 'Zimski solsticijski dež (5–10 utrinkov na uro) v smeri Severnice.' },
    { id: 'quadrantids-2027', title: '✨ Meteorski dež Kvadrantidi', start: '2027-01-03T23:00:00', end: '2027-01-04T05:00:00', dateLabel: '3.–4. januar 2027', where: 'Severovzhodno nebo.', desc: 'Močan januarski meteorski dež z modrikastimi utrinki.' },
    { id: 'lunar-feb-2027', title: '🌑 Polsenčni Lunin mrk', start: '2027-02-20T22:15:00', end: '2027-02-21T02:10:00', dateLabel: '20.–21. februar 2027 (vrh 00:12)', where: 'Visoko na južnem nebu.', desc: 'Luna potuje skozi zunanjo Zemljino senco in rahlo potemni.' },
    { id: 'solar-aug-2027', title: '☀️ Delni Sončev mrk v Sloveniji!', start: '2027-08-02T10:00:00', end: '2027-08-02T12:30:00', dateLabel: '2. avgust 2027 (dopoldne)', where: 'Proti Soncu – OBVEZNO z zaščitnimi očali!', desc: 'Redek nebesni spektakel: v Sloveniji bo Luna zakrila velik del Sonca (~50 %).' },
    { id: 'perseids-2027', title: '🌠 Poletni utrinki Perzeidi', start: '2027-08-12T22:30:00', end: '2027-08-13T04:00:00', dateLabel: '12.–13. avgust 2027', where: 'Po celem nebu (izvir iz Kasiopeje).', desc: 'Priljubljene poletne zvezde padalice ("Solze sv. Lovrenca").' }
  ];

  function updateNext24Banner() {
    const bar = document.getElementById('next24Bar');
    if (!bar) return;
    const now = new Date();
    const nowMs = now.getTime();
    const horizonMs = nowMs + 24 * 3600 * 1000;

    // 1. Preveri dogodke iz Novičk v naslednjih 24 urah (ali prav zdaj aktivne)
    const activeOrSoon = ASTRONOMICAL_EVENTS
      .map(ev => ({ ...ev, startMs: new Date(ev.start).getTime(), endMs: new Date(ev.end).getTime(), isNewsEvent: true }))
      .filter(ev => ev.endMs > nowMs && ev.startMs <= horizonMs)
      .sort((a, b) => a.startMs - b.startMs);

    // 2. Dodaj Polno luno, če nastopi v naslednjih 24 urah
    const nextFull = getNextFullMoon(now);
    const fullStart = nextFull.getTime();
    const fullEnd = fullStart + 2 * 3600 * 1000;
    if (fullStart > nowMs && fullStart <= horizonMs) {
      activeOrSoon.push({
        id: 'full-moon-24h',
        title: `🌕 Polna luna ob ${formatTime(nextFull)}`,
        startMs: fullStart,
        endMs: fullEnd,
        isNewsEvent: false
      });
      activeOrSoon.sort((a, b) => a.startMs - b.startMs);
    }

    if (activeOrSoon.length === 0) {
      bar.className = 'next24-bar';
      bar.onclick = null;
      bar.innerHTML = `<span>⏳ <strong>Naslednjih 24 ur:</strong> Ni posebnih nebesnih dogodkov (mrk, polna luna, meteorski dež).</span>`;
      return;
    }

    const ev = activeOrSoon[0];
    const isNow = ev.startMs <= nowMs;
    const whenTxt = isNow ? 'PRAV ZDAJ!' : `začne ${formatRelativeTime(new Date(ev.startMs))} (ob ${formatTime(new Date(ev.startMs))})`;

    bar.className = ev.isNewsEvent ? 'next24-bar has-event clickable' : 'next24-bar has-event';
    bar.innerHTML = `
      <span>⏳ <strong>V naslednjih 24 urah:</strong> ${ev.title} · <em>${whenTxt}</em></span>
      ${ev.isNewsEvent ? `<span style="font-size:0.76rem; color:var(--gold); font-weight:700;">Odpri v Novičkah →</span>` : ''}
    `;

    bar.onclick = ev.isNewsEvent ? () => {
      state.highlightedEventId = ev.id;
      switchTab('news', true, true);
      setTimeout(() => {
        const el = document.getElementById(`ev-${ev.id}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
    } : null;
  }

  // === 6. ZVOK ===
  let audioCtx = null;
  function playRadarPing(doubleChime = false) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const tone = (freq, delay, dur) => {
        const now = audioCtx.currentTime + delay;
        const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
        osc.type = 'sine'; osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        osc.connect(gain); gain.connect(audioCtx.destination);
        osc.start(now); osc.stop(now + dur + 0.02);
      };
      tone(1046.5, 0, 0.45);
      if (doubleChime) tone(1318.5, 0.16, 0.55);
    } catch (_) {}
  }

  // === 7. KLASIFIKACIJA IN OPISI ===
  function classifyObject(name, sourceGroup) {
    const u = name.toUpperCase();
    if (u.includes('ISS') || u.includes('ZARYA') || u.includes('TIANGONG') || u.includes('CSS')) return 'station';
    if (u.includes('STARLINK') || sourceGroup === 'starlink') return 'starlink';
    if (u.includes('R/B') || u.includes('DEB') || u.includes('SL-') || u.includes('CZ-') || u.includes('ARIANE') || u.includes('FALCON 9 DEB')) return 'debris';
    return 'sat';
  }

  function describeSatellite(name, layerCat) {
    const u = name.toUpperCase();
    if (u.includes('ISS') || u.includes('ZARYA')) return { emoji: '🚀', layerCat: 'station', typeLabel: 'Vesoljska postaja', wikiQuery: 'International Space Station', what: 'Velikanski vesoljski laboratorij velikosti nogometnega igrišča, v katerem živijo in delajo astronavti!', fact: 'Zemljo obkroži 16-krat na dan – astronavti vidijo sončni vzhod vsakih 90 minut.' };
    if (u.includes('TIANGONG') || u.includes('CSS')) return { emoji: '🚀', layerCat: 'station', typeLabel: 'Kitajska vesoljska postaja', wikiQuery: 'Tiangong space station', what: 'Sodobna vesoljska postaja Tiangong ("Nebeška palača"), kjer tajkonavti izvajajo poskuse v breztežnosti.', fact: 'Na nočnem nebu je pogosto druga najsvetlejša postaja takoj za ISS.' };
    if (u.includes('HST') || u.includes('HUBBLE')) return { emoji: '🔭', layerCat: 'sat', typeLabel: 'Vesoljski teleskop', wikiQuery: 'Hubble Space Telescope', what: 'Slavni vesoljski teleskop Hubble, ki že od leta 1990 slika oddaljene galaksije.', fact: 'Velik je kot šolski avtobus!' };
    if (layerCat === 'starlink' || u.includes('STARLINK')) return { emoji: '🚂', layerCat: 'starlink', typeLabel: 'Starlink satelit', wikiQuery: STARLINK_PHOTO, what: 'Internetni satelit podjetja SpaceX, ki pošilja hiter internet na Zemljo.', fact: 'Takoj po izstrelitvi letijo v vrsti kot svetleč "vesoljski vlakec"!' };
    if (u.includes('NOAA') || u.includes('METOP') || u.includes('METEOR') || u.includes('FENGYUN')) return { emoji: '☁️', layerCat: 'sat', typeLabel: 'Vremenski satelit', wikiQuery: u.includes('NOAA') ? 'NOAA-19' : 'Weather satellite', what: 'Vremenski satelit, ki s kamerami spremlja oblake, nevihte in oceane.', fact: 'Brez njih vremenske napovedi ne bi bile niti približno tako natančne.' };
    if (u.includes('SENTINEL') || u.includes('LANDSAT') || u.includes('TERRA') || u.includes('AQUA') || u.includes('ENVISAT') || u.includes('ALOS')) return { emoji: '🌍', layerCat: 'sat', typeLabel: 'Opazovalni satelit', wikiQuery: u.includes('SENTINEL') ? 'Copernicus Programme' : 'Earth observation satellite', what: 'Vesoljski fotograf, ki spremlja gozdove, ledenike, poplave in mesta.', fact: 'Evropski sateliti Sentinel zaznajo celo milimetrske premike tal.' };
    if (layerCat === 'debris') return { emoji: '🔥', layerCat: 'debris', typeLabel: 'Vesoljski odpad / del rakete', wikiQuery: 'Space debris', what: 'Prazna stopnja rakete ali odslužen del opreme, ki še vedno kroži okrog Zemlje.', fact: 'Ker so stare raketne stopnje velike in kovinske, na nebu zelo močno odbijajo sončno svetlobo!' };
    return { emoji: '🛰️', layerCat: 'sat', typeLabel: 'Aktivni satelit', wikiQuery: 'Artificial satellite', what: 'Znanstveni, komunikacijski ali opazovalni satelit na tihi poti visoko nad atmosfero.', fact: 'Kar vidiš na nebu, ni njegova lučka, temveč odsev Sonca na sončnih celicah.' };
  }

  // === 8. ASTRO MATEMATIKA ===
  function getSunEciUnit(date) {
    const jd = date.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
    const L = ((280.460 + 0.9856474 * n) % 360 + 360) % 360;
    const g = (((357.528 + 0.9856003 * n) % 360 + 360) % 360) * DEG2RAD;
    const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG2RAD;
    const eps = (23.439 - 0.0000004 * n) * DEG2RAD;
    return { x: Math.cos(lambda), y: Math.cos(eps) * Math.sin(lambda), z: Math.sin(eps) * Math.sin(lambda) };
  }

  function getSunLookAngles(date, observerGd, gmst) {
    const u = getSunEciUnit(date);
    const sunEcf = satellite.eciToEcf({ x: u.x * AU_KM, y: u.y * AU_KM, z: u.z * AU_KM }, gmst);
    const look = satellite.ecfToLookAngles(observerGd, sunEcf);
    return { elevDeg: look.elevation * RAD2DEG, azDeg: look.azimuth * RAD2DEG };
  }

  function isSatelliteSunlit(posEci, sunUnit) {
    const proj = posEci.x * sunUnit.x + posEci.y * sunUnit.y + posEci.z * sunUnit.z;
    if (proj >= 0) return true;
    const r2 = posEci.x * posEci.x + posEci.y * posEci.y + posEci.z * posEci.z;
    return (r2 - proj * proj) > EARTH_RADIUS_KM * EARTH_RADIUS_KM;
  }

  function azimuthToCompass(deg) {
    const dirs = ['S', 'SV', 'V', 'JV', 'J', 'JZ', 'Z', 'SZ'];
    return dirs[Math.round(((deg % 360) / 45)) % 8];
  }

  function compassFullName(abbr) {
    const map = {
      S: 'Severu', SV: 'Severovzhodu', V: 'Vzhodu', JV: 'Jugovzhodu',
      J: 'Jugu', JZ: 'Jugozahodu', Z: 'Zahodu', SZ: 'Severozahodu'
    };
    return map[abbr] || abbr;
  }

  function formatTime(d) { return d.toLocaleTimeString('sl-SI', { hour: '2-digit', minute: '2-digit' }); }

  function formatDayLabel(d) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((target - today) / 86400000);
    if (diffDays === 0) return 'Danes';
    if (diffDays === 1) return 'Jutri';
    return d.toLocaleDateString('sl-SI', { weekday: 'short', day: 'numeric', month: 'numeric' });
  }

  function formatRelativeTime(futureDate) {
    const mins = Math.round((futureDate.getTime() - Date.now()) / 60000);
    if (mins <= 0) return 'prav zdaj';
    if (mins < 60) return `čez ${mins} min`;
    const hrs = Math.floor(mins / 60), remM = mins % 60;
    if (hrs < 24) return `čez ${hrs}h ${remM}m`;
    return `čez ${Math.floor(hrs / 24)} dni`;
  }

  // === 9. CELESTRAK NALAGANJE (BREZ FIKSNIH GEO SATELITOV) ===
  const inFlightCelesTrak = new Map();

  async function fetchCelesTrakGroup(group, forceFresh = false) {
    const cacheKey = `nebesni_radar_celestrak_v4_${group}`;
    let staleBackup = null;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.data)) {
          const totalCount = typeof parsed.totalCount === 'number' ? parsed.totalCount : parsed.data.length;
          if (group === 'starlink' && totalCount > (state.starlinkTotalCount || 0)) {
            state.starlinkTotalCount = totalCount;
          }
          if (!forceFresh && Date.now() - parsed.ts < CACHE_MAX_AGE_MS) {
            return { records: parsed.data, totalCount, cachedAt: parsed.ts, stale: false };
          }
          staleBackup = { records: parsed.data, totalCount, cachedAt: parsed.ts, stale: true };
        }
      }
    } catch (_) {}

    if (inFlightCelesTrak.has(group)) {
      return inFlightCelesTrak.get(group);
    }

    const reqPromise = (async () => {
      const urls = group === 'starlink'
        ? [
            'https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=json',
            'https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink&FORMAT=json'
          ]
        : [`https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=json`];

      let lastErr = null;
      for (const url of urls) {
        try {
          const resp = await fetch(url, { cache: 'no-store' });
          if (!resp.ok) {
            const detail = (await resp.text().catch(() => '')).trim().slice(0, 180);
            const err = new Error(detail ? `HTTP ${resp.status}: ${detail}` : `HTTP ${resp.status}`);
            err.status = resp.status;
            throw err;
          }
          let records = await resp.json();
          if (!Array.isArray(records)) throw new Error('Neveljaven format odgovora CelesTrak.');
          let totalCount = records.length;
          if (group === 'starlink') {
            state.starlinkAllRecords = records;
            state.starlinkTotalCount = totalCount;
            records = [...records].sort((a, b) => (b.MEAN_MOTION || 0) - (a.MEAN_MOTION || 0)).slice(0, 180);
          } else {
            // Izločimo geostacionarne satelite (MEAN_MOTION < 2.0), da so na radarju le premikajoči objekti
            records = records.filter(r => (r.MEAN_MOTION || 0) >= 2.0).slice(0, 180);
            totalCount = records.length;
          }
          const ts = Date.now();
          try { localStorage.setItem(cacheKey, JSON.stringify({ ts, data: records, totalCount })); } catch (_) {}
          return { records, totalCount, cachedAt: ts, stale: false };
        } catch (err) {
          lastErr = err;
        }
      }

      if (staleBackup) return staleBackup;
      throw lastErr || new Error('Povezava s CelesTrak ni uspela.');
    })().finally(() => {
      inFlightCelesTrak.delete(group);
    });

    inFlightCelesTrak.set(group, reqPromise);
    return reqPromise;
  }

  function updateRefreshHeader() {
    const el = document.getElementById('refreshInfo');
    if (state.isRefreshing) { el.textContent = '🔄 Posodabljam podatke s strežnika...'; return; }
    if (!state.lastRefreshTs) return;
    const last = new Date(state.lastRefreshTs), next = new Date(state.lastRefreshTs + CACHE_MAX_AGE_MS);
    el.textContent = state.usedStaleBackup
      ? `⚠️ Shranjeno: ${formatTime(last)} (omejitev strežnika)`
      : `🔄 Osveženo: ${formatTime(last)} · Naslednja: ${formatTime(next)}`;
  }

  async function ensureSatelliteJs() {
    if (typeof window.satellite !== 'undefined') return true;
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/satellite.js@5.0.0/dist/satellite.min.js';
      s.onload = () => resolve(typeof window.satellite !== 'undefined');
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  async function loadAllLayers(forceFresh = false) {
    if (state.isRefreshing) return;
    state.isRefreshing = true;
    const btn = document.getElementById('refreshDataBtn');
    if (btn) btn.disabled = true;
    updateRefreshHeader();
    if (!state.satellites.length) document.getElementById('countBadge').textContent = 'Nalagam sloje...';

    const ok = await ensureSatelliteJs();
    if (!ok) {
      state.isRefreshing = false; if (btn) btn.disabled = false;
      document.getElementById('countBadge').textContent = 'Napaka knjižnice'; return;
    }

    try {
      const results = await Promise.allSettled([
        fetchCelesTrakGroup('stations', forceFresh),
        fetchCelesTrakGroup('visual', forceFresh),
        fetchCelesTrakGroup('weather', forceFresh),
        fetchCelesTrakGroup('starlink', forceFresh)
      ]);

      const mapById = new Map();
      let freshCount = 0, newestFreshTs = 0, fallbackTs = 0;
      const groupTags = ['stations', 'visual', 'weather', 'starlink'];

      results.forEach((res, idx) => {
        if (res.status !== 'fulfilled') return;
        const { records, cachedAt, stale } = res.value;
        if (!stale) { freshCount++; if (cachedAt > newestFreshTs) newestFreshTs = cachedAt; }
        else if (cachedAt > fallbackTs) fallbackTs = cachedAt;

        const srcTag = groupTags[idx];
        const maxTake = srcTag === 'starlink' ? 120 : 140;
        for (const omm of records.slice(0, maxTake)) {
          if ((omm.MEAN_MOTION || 0) < 2.0) continue; // Varnostno: brez nevidnih GEO satelitov
          const id = String(omm.NORAD_CAT_ID);
          if (mapById.has(id)) continue;
          try {
            const satrec = satellite.json2satrec(omm);
            const name = (omm.OBJECT_NAME || 'Neznan objekt').trim();
            const layerCat = classifyObject(name, srcTag);
            const info = describeSatellite(name, layerCat);
            mapById.set(id, { id, name, omm, satrec, layerCat, info });
          } catch (_) {}
        }
      });

      state.satellites = Array.from(mapById.values());
      state.issSat = state.satellites.find(s => s.name.toUpperCase().includes('ISS (ZARYA)') || s.id === '25544') || null;
      state.usedStaleBackup = freshCount === 0;
      state.lastRefreshTs = freshCount > 0 ? newestFreshTs : (fallbackTs || Date.now());
      state.passesCache.clear();
      state.issNextPass = null;
      if (results[3] && results[3].status === 'fulfilled' && !results[3].value.stale) {
        state.starlinkSummary = null;
      }
      updateIssTopStrip();
      recomputePositions();
      if (state.activeTab) renderSidePanel();
    } catch (_) {
      document.getElementById('countBadge').textContent = 'Napaka povezave';
    } finally {
      state.isRefreshing = false;
      if (btn) btn.disabled = false;
      updateRefreshHeader();
    }
  }

  // === 10. RUBRIKA ISS ===
  function updateIssTopStrip() {
    const strip = document.getElementById('issStrip');
    const txt = document.getElementById('issStripText');
    const act = document.getElementById('issStripActions');
    if (!state.issSat || typeof satellite === 'undefined') {
      txt.innerHTML = 'Podatki postaje trenutno niso na voljo.'; act.innerHTML = ''; return;
    }

    const now = getSimNow(), gmst = satellite.gstime(now);
    const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
    const isDark = getSunLookAngles(now, observerGd, gmst).elevDeg < -4.0;
    const pv = satellite.propagate(state.issSat.satrec, now);

    let liveElev = -90, liveAz = 0, liveSunlit = false;
    if (pv && pv.position && !Number.isNaN(pv.position.x)) {
      const look = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(pv.position, gmst));
      liveElev = look.elevation * RAD2DEG;
      liveAz = ((look.azimuth * RAD2DEG) % 360 + 360) % 360;
      liveSunlit = isSatelliteSunlit(pv.position, getSunEciUnit(now));
    }

    if (!state.issNextPass || state.issNextPass.end.getTime() < Date.now()) {
      state.issNextPass = computeNextVisiblePasses(state.issSat)[0] || null;
    }

    if (liveElev >= 5 && liveSunlit && isDark) {
      strip.classList.add('live-now');
      const dirAbbr = azimuthToCompass(liveAz);
      txt.innerHTML = `
        <div><strong>VIDNA ZDAJ NA NEBU!</strong></div>
        <div class="iss-subline">🧭 Poglej proti <strong>${compassFullName(dirAbbr)} (${dirAbbr})</strong> · ${liveAz.toFixed(1)}°, višina ${liveElev.toFixed(1)}°</div>
      `;
      act.innerHTML = `<button class="btn-sm active-pink" id="stripShowIssBtn">Podrobnosti</button>`;
    } else if (state.issNextPass) {
      strip.classList.remove('live-now');
      const p = state.issNextPass;
      const prefix = liveElev >= 5 ? `Nad obzorjem (${liveElev.toFixed(0)}°, podnevi/v senci) · ` : '';
      txt.innerHTML = `
        <div>${prefix}<strong>Naslednji viden prelet:</strong> ${formatDayLabel(p.start)} ob <strong>${formatTime(p.start)}</strong></div>
        <div class="iss-subline">(${formatRelativeTime(p.start)}) · 🧭 Poglej proti <strong>${compassFullName(p.startDir)} (${p.startDir})</strong> → ${p.endDir}, maks. ${p.maxElev}°</div>
      `;
      act.innerHTML = `<button class="btn-sm" id="stripShowIssBtn">Podrobnosti</button><button class="btn-sm active" id="stripCalIssBtn">📅 Koledar</button>`;
    } else {
      strip.classList.remove('live-now');
      txt.innerHTML = `V naslednjih 7 dneh ni ugodnega večernega/jutranjega vidnega prehoda.`;
      act.innerHTML = `<button class="btn-sm" id="stripShowIssBtn">Podrobnosti</button>`;
    }

    const showBtn = document.getElementById('stripShowIssBtn');
    if (showBtn) showBtn.addEventListener('click', () => { state.selectedId = state.issSat.id; switchTab('iss', true, true); });
    const calBtn = document.getElementById('stripCalIssBtn');
    if (calBtn && state.issNextPass) calBtn.addEventListener('click', () => {
      const p = state.issNextPass;
      downloadIcsEvent(`🚀 Prelet ISS (${p.startDir} → ${p.endDir}, ${p.maxElev}°)`, p.start, p.end,
        `ISS bo vidna od ${formatTime(p.start)} do ${formatTime(p.end)}. Poglej proti ${compassFullName(p.startDir)} (${p.startDir} → ${p.endDir}), maks. ${p.maxElev}°.`, 'iss-prelet.ics');
    });
  }

  // === 11. PRERAČUN POLOŽAJEV ===
  function propagateSingleSat(sat, now) {
    const gmst = satellite.gstime(now);
    const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
    const pv = satellite.propagate(sat.satrec, now);
    if (!pv || !pv.position || Number.isNaN(pv.position.x)) return null;
    const look = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(pv.position, gmst));
    const gd = satellite.eciToGeodetic(pv.position, gmst);
    const speedKms = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
    return {
      azDeg: ((look.azimuth * RAD2DEG) % 360 + 360) % 360,
      elevDeg: look.elevation * RAD2DEG,
      rangeKm: look.rangeSat,
      altKm: gd.height,
      latDeg: gd.latitude * RAD2DEG,
      lonDeg: gd.longitude * RAD2DEG,
      speedKmh: speedKms * 3600,
      sunlit: isSatelliteSunlit(pv.position, getSunEciUnit(now))
    };
  }

  function recomputePositions() {
    if (typeof satellite === 'undefined') return;
    const now = getSimNow(), gmst = satellite.gstime(now);
    const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
    const sunUnit = getSunEciUnit(now);
    const sunLook = getSunLookAngles(now, observerGd, gmst);
    const isDarkForViewing = sunLook.elevDeg < -4.0;

    drawSunArcWidget(now, sunLook.elevDeg);
    updateNext24Banner();

    const clockEl = document.getElementById('clockStatus');
    if (clockEl) {
      clockEl.textContent = (state.simSpeed > 1 ? `⏩ ${state.simSpeed}× · ` : '') + now.toLocaleTimeString('sl-SI');
    }

    const visibleList = [];
    for (const sat of state.satellites) {
      if (sat.layerCat === 'station' && !state.layers.stations) continue;
      if (sat.layerCat === 'sat' && !state.layers.sat) continue;
      if (sat.layerCat === 'starlink' && !state.layers.starlink) continue;
      if (sat.layerCat === 'debris' && !state.layers.debris) continue;

      const pv = satellite.propagate(sat.satrec, now);
      if (!pv || !pv.position || Number.isNaN(pv.position.x)) continue;
      const look = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(pv.position, gmst));
      const elevDeg = look.elevation * RAD2DEG;
      if (elevDeg < 2) continue;

      const azDeg = ((look.azimuth * RAD2DEG) % 360 + 360) % 360;
      const sunlit = isSatelliteSunlit(pv.position, sunUnit);
      const nakedEyeNow = sunlit && isDarkForViewing && elevDeg >= 5;
      if (state.filterMode === 'visible' && !nakedEyeNow) continue;

      const gd = satellite.eciToGeodetic(pv.position, gmst);
      const speedKms = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
      visibleList.push({
        ...sat, azDeg, elevDeg, rangeKm: look.rangeSat, altKm: gd.height,
        speedKmh: speedKms * 3600, sunlit, nakedEyeNow
      });
    }

    state.livePositions = visibleList;
    if (state.satellites.length > 0) {
      document.getElementById('countBadge').textContent =
        state.filterMode === 'visible' ? `Vidnih zdaj: ${visibleList.length}` : `Nad obzorjem: ${visibleList.length}`;
    }

    if (state.issSat && state.simSpeed === 1) {
      const issNow = propagateSingleSat(state.issSat, now);
      if (issNow && issNow.elevDeg >= 5 && !state.issAboveNotified) {
        state.issAboveNotified = true; updateIssTopStrip();
        if (state.issPingOn) playRadarPing(true);
      } else if (issNow && issNow.elevDeg < 1 && state.issAboveNotified) {
        state.issAboveNotified = false; updateIssTopStrip();
      }
    }

    // Živo osveževanje seznama "Trenutno najvišje nad tabo" vsake 3 s
    if (state.activeTab === 'object' && !state.selectedId && state.panelOpen) {
      if (Date.now() - state.lastListRefreshMs >= 3000) {
        state.lastListRefreshMs = Date.now();
        renderObjectTab();
      }
    }

    const activeDetailSat = state.activeTab === 'iss'
      ? state.issSat
      : (state.activeTab === 'object' && state.selectedId ? state.satellites.find(s => s.id === state.selectedId) : null);

    if (activeDetailSat && state.panelOpen) {
      updateSelectedTrail(now, observerGd, activeDetailSat);
      const liveData = propagateSingleSat(activeDetailSat, now);
      if (liveData) {
        const angEl = document.getElementById('liveSkyAngle');
        const rngEl = document.getElementById('liveRangeKm');
        const altEl = document.getElementById('liveAltKm');
        if (angEl) angEl.textContent = liveData.elevDeg >= 0
          ? `${azimuthToCompass(liveData.azDeg)} (${liveData.azDeg.toFixed(1)}°) · ${liveData.elevDeg.toFixed(1)}°`
          : `Za obzorjem (${liveData.elevDeg.toFixed(0)}°)`;
        if (rngEl) rngEl.textContent = `${Math.round(liveData.rangeKm).toLocaleString('sl-SI')} km`;
        if (altEl) altEl.textContent = `${Math.round(liveData.altKm).toLocaleString('sl-SI')} km`;
      }
    }
  }

  function updateSelectedTrail(now, observerGd, satOverride = null) {
    const sat = satOverride || state.satellites.find(s => s.id === state.selectedId);
    if (!sat) { state.selectedTrail = []; return; }
    const pts = [];
    for (let sec = -90; sec <= 300; sec += 20) {
      const t = new Date(now.getTime() + sec * 1000);
      const pv = satellite.propagate(sat.satrec, t);
      if (!pv || !pv.position || Number.isNaN(pv.position.x)) continue;
      const look = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(pv.position, satellite.gstime(t)));
      const elevDeg = look.elevation * RAD2DEG;
      if (elevDeg >= 0) pts.push({ azDeg: ((look.azimuth * RAD2DEG) % 360 + 360) % 360, elevDeg });
    }
    state.selectedTrail = pts;
  }

  function computeNextVisiblePasses(sat) {
    const cacheKey = `${sat.id}_${state.lat.toFixed(2)}_${state.lon.toFixed(2)}`;
    if (state.passesCache.has(cacheKey)) return state.passesCache.get(cacheKey);
    const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
    const passes = [];
    const startMs = Date.now(), endMs = startMs + 7 * 24 * 3600 * 1000;
    let t = startMs;

    while (t < endMs && passes.length < 3) {
      const d = new Date(t), gmst = satellite.gstime(d);
      if (getSunLookAngles(d, observerGd, gmst).elevDeg > -3.5) { t += 10 * 60 * 1000; continue; }
      const pv = satellite.propagate(sat.satrec, d);
      if (pv && pv.position && !Number.isNaN(pv.position.x)) {
        const look = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(pv.position, gmst));
        const elev = look.elevation * RAD2DEG;
        if (elev >= 10 && isSatelliteSunlit(pv.position, getSunEciUnit(d))) {
          let passStart = t, passEnd = t, maxElev = elev;
          let startAz = ((look.azimuth * RAD2DEG) % 360 + 360) % 360, endAz = startAz;
          for (let bt = t - 15000; bt >= t - 15 * 60000; bt -= 15000) {
            const bd = new Date(bt), bgmst = satellite.gstime(bd);
            if (getSunLookAngles(bd, observerGd, bgmst).elevDeg > -3.5) break;
            const bpv = satellite.propagate(sat.satrec, bd);
            if (!bpv || !bpv.position) break;
            const bl = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(bpv.position, bgmst));
            const be = bl.elevation * RAD2DEG;
            if (be < 8 || !isSatelliteSunlit(bpv.position, getSunEciUnit(bd))) break;
            passStart = bt; startAz = ((bl.azimuth * RAD2DEG) % 360 + 360) % 360; if (be > maxElev) maxElev = be;
          }
          for (let ft = t + 15000; ft <= t + 45 * 60000; ft += 15000) {
            const fd = new Date(ft), fgmst = satellite.gstime(fd);
            if (getSunLookAngles(fd, observerGd, fgmst).elevDeg > -3.5) break;
            const fpv = satellite.propagate(sat.satrec, fd);
            if (!fpv || !fpv.position) break;
            const fl = satellite.ecfToLookAngles(observerGd, satellite.eciToEcf(fpv.position, fgmst));
            const fe = fl.elevation * RAD2DEG;
            if (fe < 8 || !isSatelliteSunlit(fpv.position, getSunEciUnit(fd))) break;
            passEnd = ft; endAz = ((fl.azimuth * RAD2DEG) % 360 + 360) % 360; if (fe > maxElev) maxElev = fe;
          }
          passes.push({ start: new Date(passStart), end: new Date(passEnd), maxElev: Math.round(maxElev), startDir: azimuthToCompass(startAz), endDir: azimuthToCompass(endAz) });
          t = passEnd + 25 * 60 * 1000; continue;
        }
      }
      t += 45 * 1000;
    }
    state.passesCache.set(cacheKey, passes);
    return passes;
  }

  async function fetchWikiPhoto(query) {
    if (state.photoCache.has(query)) return state.photoCache.get(query);
    try {
      if (query.startsWith('File:')) {
        const api = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url&iiurlwidth=640&format=json&origin=*`;
        const data = await (await fetch(api)).json();
        const pages = data?.query?.pages;
        if (pages) {
          const first = Object.values(pages)[0];
          const url = first?.imageinfo?.[0]?.thumburl || first?.imageinfo?.[0]?.url;
          if (url) {
            const out = { url, title: query.replace('File:', '').replace(/_/g, ' ').replace(/\.[^.]+$/, '') };
            state.photoCache.set(query, out);
            return out;
          }
        }
      } else {
        const api = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=1&prop=pageimages&pithumbsize=640&format=json&origin=*`;
        const data = await (await fetch(api)).json();
        const pages = data?.query?.pages;
        if (pages) {
          const first = Object.values(pages)[0];
          if (first?.thumbnail?.source) {
            const out = { url: first.thumbnail.source, title: first.title };
            state.photoCache.set(query, out); return out;
          }
        }
      }
    } catch (_) {}
    state.photoCache.set(query, null);
    return null;
  }

  function loadHeroIssPhoto() {
    fetchWikiPhoto('International Space Station').then(photo => {
      const img = document.getElementById('heroIssImg');
      const wrap = document.querySelector('.hero-bg-photo');
      if (photo && img && wrap) {
        img.src = photo.url;
        img.onload = () => wrap.classList.add('loaded');
      }
    });
  }

  // === 12. RISANJE RADARJA (Z ZOOMOM, VLEČENJEM IN 2-SLOJNIMI OZVEZDJI) ===
  const canvas = document.getElementById('radar');
  const ctx = canvas.getContext('2d');

  function skyToCanvas(azDeg, elevDeg, cx, cy, R) {
    const r = R * (1 - Math.max(-15, Math.min(90, elevDeg)) / 90);
    const angle = state.compassOn
      ? -Math.PI / 2 + (azDeg - state.compassHeading) * DEG2RAD
      : (state.skyMirror ? -Math.PI / 2 - azDeg * DEG2RAD : -Math.PI / 2 + azDeg * DEG2RAD);
    const baseX = cx + r * Math.cos(angle);
    const baseY = cy + r * Math.sin(angle);
    return {
      x: cx + (baseX - cx) * state.zoom + state.panX,
      y: cy + (baseY - cy) * state.zoom + state.panY
    };
  }

  function drawSatIcon(x, y, sat) {
    const isSelected = sat.id === state.selectedId, cat = sat.layerCat;
    const color = cat === 'station' ? '#f472b6' : (cat === 'debris' ? '#fb923c' : (sat.sunlit ? '#fbbf24' : '#38bdf8'));
    ctx.save(); ctx.translate(x, y);

    if (isSelected) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
    }

    if (cat === 'station') {
      ctx.fillStyle = 'rgba(244, 114, 182, 0.25)'; ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.stroke();
      ctx.fillStyle = '#fbcfe8'; ctx.fillRect(-6, -5, 2.6, 10); ctx.fillRect(3.4, -5, 2.6, 10);
      ctx.fillStyle = '#f472b6'; ctx.fillRect(-2, -2.5, 4, 5);
    } else if (cat === 'starlink') {
      ctx.fillStyle = sat.sunlit ? 'rgba(251, 191, 36, 0.22)' : 'rgba(56, 189, 248, 0.16)';
      ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-5, -2); ctx.lineTo(5, 2); ctx.stroke();
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, 0, 2.4, 0, Math.PI * 2); ctx.fill();
    } else if (cat === 'debris') {
      ctx.fillStyle = sat.sunlit ? '#fbbf24' : '#fb923c';
      ctx.beginPath(); ctx.moveTo(0, -4.5); ctx.lineTo(4, 3.5); ctx.lineTo(-4, 3.5); ctx.closePath(); ctx.fill();
    } else {
      ctx.fillStyle = sat.sunlit ? 'rgba(251, 191, 36, 0.22)' : 'rgba(56, 189, 248, 0.18)';
      ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color; ctx.fillRect(-5.5, -1.5, 3, 3); ctx.fillRect(2.5, -1.5, 3, 3);
      ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function onlyStarsActive() {
    return state.showStars && !state.layers.stations && !state.layers.sat && !state.layers.starlink && !state.layers.debris;
  }

  function drawConstellations(cx, cy, R) {
    if (!state.showStars || typeof satellite === 'undefined') return;
    const gmst = satellite.gstime(getSimNow());
    const showAllTiers = onlyStarsActive() || state.zoom >= 1.6;

    for (const c of CONSTELLATIONS) {
      if (c.tier === 2 && !showAllTiers) continue;

      const proj = c.stars.map(st => {
        const hz = raDecToHorizontal(st.ra, st.dec, gmst, state.lat, state.lon);
        return { ...st, ...hz, ...skyToCanvas(hz.azDeg, hz.elevDeg, cx, cy, R) };
      });
      const visibleStars = proj.filter(p => p.elevDeg > 0);
      if (visibleStars.length < 2) continue;

      ctx.strokeStyle = c.tier === 1 ? 'rgba(148, 163, 184, 0.34)' : 'rgba(125, 211, 252, 0.26)';
      ctx.lineWidth = 1.1;
      for (const [i, j] of c.lines) {
        if (proj[i].elevDeg > -5 || proj[j].elevDeg > -5) {
          ctx.beginPath(); ctx.moveTo(proj[i].x, proj[i].y); ctx.lineTo(proj[j].x, proj[j].y); ctx.stroke();
        }
      }
      for (const st of proj) {
        if (st.elevDeg <= 0) continue;
        const sz = st.belt ? 2.5 : (st.mag < 1.5 ? 2.5 : (st.mag < 2.6 ? 1.9 : 1.4));
        ctx.fillStyle = st.belt ? '#fef08a' : (st.label ? '#fde68a' : 'rgba(226, 232, 240, 0.85)');
        ctx.beginPath(); ctx.arc(st.x, st.y, sz, 0, Math.PI * 2); ctx.fill();
        if (st.belt) {
          ctx.fillStyle = 'rgba(254, 240, 138, 0.26)';
          ctx.beginPath(); ctx.arc(st.x, st.y, 5.2, 0, Math.PI * 2); ctx.fill();
        }
        if (st.label && (st.label.startsWith('★') || st.belt || showAllTiers)) {
          ctx.font = st.belt || st.label.startsWith('★') ? 'bold 9.5px system-ui' : '9px system-ui';
          ctx.fillStyle = st.belt ? 'rgba(254, 240, 138, 0.92)' : 'rgba(253, 230, 138, 0.86)';
          ctx.textAlign = 'left';
          ctx.fillText(st.label, st.x + 6, st.y - 4);
        }
      }
      const avgX = visibleStars.reduce((s, p) => s + p.x, 0) / visibleStars.length;
      const avgY = visibleStars.reduce((s, p) => s + p.y, 0) / visibleStars.length;
      ctx.font = 'bold 10px system-ui';
      ctx.fillStyle = c.tier === 1 ? 'rgba(186, 230, 253, 0.72)' : 'rgba(148, 163, 184, 0.68)';
      ctx.textAlign = 'center';
      ctx.fillText(c.name.toUpperCase(), avgX, avgY + 13);
    }

    if (!showAllTiers) {
      for (const gs of GUIDE_STARS) {
        const hz = raDecToHorizontal(gs.ra, gs.dec, gmst, state.lat, state.lon);
        if (hz.elevDeg <= 2) continue;
        const p = skyToCanvas(hz.azDeg, hz.elevDeg, cx, cy, R);
        ctx.fillStyle = 'rgba(248, 250, 252, 0.9)'; ctx.beginPath(); ctx.arc(p.x, p.y, 2.3, 0, Math.PI * 2); ctx.fill();
        ctx.font = '9px system-ui'; ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
        ctx.textAlign = 'left'; ctx.fillText(gs.name, p.x + 5, p.y + 3);
      }
    }
  }

  function drawRadar() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

      ctx.save(); ctx.scale(dpr, dpr);
      const size = rect.width, cx = size / 2, cy = size / 2, R = size * 0.485;
      ctx.clearRect(0, 0, size, size);

      // Obrežemo celotno vsebino radarja na krog R
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();

      const grad = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R);
      grad.addColorStop(0, '#0f1d36'); grad.addColorStop(1, '#050912');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, size, size);

      state.sweepAngle = (state.sweepAngle + 0.012) % (Math.PI * 2);
      ctx.save(); ctx.beginPath(); ctx.moveTo(cx + state.panX, cy + state.panY);
      ctx.arc(cx + state.panX, cy + state.panY, R * state.zoom, state.sweepAngle, state.sweepAngle + 0.35);
      ctx.closePath(); ctx.fillStyle = 'rgba(56, 189, 248, 0.05)'; ctx.fill(); ctx.restore();

      const zCx = cx + state.panX, zCy = cy + state.panY, zR = R * state.zoom;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)'; ctx.lineWidth = 1;
      [1, 2 / 3, 1 / 3].forEach((scale, idx) => {
        ctx.beginPath(); ctx.arc(zCx, zCy, zR * scale, 0, Math.PI * 2); ctx.stroke();
        if (idx > 0) {
          ctx.fillStyle = 'rgba(136, 158, 194, 0.45)'; ctx.font = '10px system-ui'; ctx.textAlign = 'left';
          ctx.fillText(`${idx * 30}°`, zCx + 4, zCy - zR * scale + 11);
        }
      });

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      [0, 90].forEach(az => {
        const p1 = skyToCanvas(az, 0, cx, cy, R), p2 = skyToCanvas(az + 180, 0, cx, cy, R);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      });

      drawConstellations(cx, cy, R);

      if (state.selectedTrail.length > 1) {
        ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)'; ctx.lineWidth = 1.8;
        ctx.beginPath();
        state.selectedTrail.forEach((pt, i) => {
          const p = skyToCanvas(pt.azDeg, pt.elevDeg, cx, cy, R);
          if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke(); ctx.restore();
      }

      for (const sat of state.livePositions) {
        const p = skyToCanvas(sat.azDeg, sat.elevDeg, cx, cy, R);
        drawSatIcon(p.x, p.y, sat);
        if (sat.layerCat === 'station' || sat.id === state.selectedId || sat.id === state.hoveredId) {
          ctx.font = sat.id === state.selectedId ? 'bold 11px system-ui' : '10px system-ui';
          ctx.fillStyle = '#f8fafc'; ctx.textAlign = 'left';
          ctx.fillText(sat.name.replace(' (ZARYA)', ''), p.x + 11, p.y - 6);
        }
        sat._px = p.x; sat._py = p.y;
      }

      ctx.restore(); // Konec krožnega obrezovanja

      // Zunanji rob kroga in oznake strani neba (vedno jasno vidni na robu kroga!)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();

      const cardinals = [
        { label: 'S', az: 0, main: true }, { label: 'SV', az: 45, main: false },
        { label: 'V', az: 90, main: true }, { label: 'JV', az: 135, main: false },
        { label: 'J', az: 180, main: true }, { label: 'JZ', az: 225, main: false },
        { label: 'Z', az: 270, main: true }, { label: 'SZ', az: 315, main: false }
      ];
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const c of cardinals) {
        if (!c.main && !state.compassOn) continue;
        const rEdge = R - 13;
        const angle = state.compassOn
          ? -Math.PI / 2 + (c.az - state.compassHeading) * DEG2RAD
          : (state.skyMirror ? -Math.PI / 2 - c.az * DEG2RAD : -Math.PI / 2 + c.az * DEG2RAD);
        const lx = cx + rEdge * Math.cos(angle), ly = cy + rEdge * Math.sin(angle);
        ctx.font = c.main ? 'bold 12px system-ui' : '10px system-ui';
        ctx.fillStyle = c.label === 'S' ? '#7dd3fc' : (c.main ? '#e2e8f0' : 'rgba(226,232,240,0.7)');
        ctx.fillText(c.label, lx, ly);
      }

      if (state.compassOn) {
        ctx.fillStyle = '#34d399';
        ctx.beginPath(); ctx.moveTo(cx, cy - R + 12); ctx.lineTo(cx - 5, cy - R + 2); ctx.lineTo(cx + 5, cy - R + 2); ctx.closePath(); ctx.fill();
      }

      ctx.restore();
    }
    requestAnimationFrame(drawRadar);
  }

  // === 13. VESOLJSKI CENTER (KOMANDNI PULT 3x3) ===
  function syncPanelCollapse() {
    const panel = document.getElementById('sidePanel');
    const btn = document.getElementById('panelToggleBtn');
    panel.classList.toggle('is-collapsed', !state.panelOpen);
    btn.classList.toggle('active', state.panelOpen);
    btn.textContent = state.panelOpen ? '▲ Skrči' : '▼ Razširi';
  }

  function syncTabButtons() {
    const map = {
      object: 'tabObject', iss: 'tabIss', starlink: 'tabStarlink',
      voyager: 'tabVoyager', launches: 'tabLaunches', alerts: 'tabAlerts',
      solar: 'tabSolar', moon: 'tabMoon', telescopes: 'tabTelescopes', news: 'tabNews'
    };
    Object.entries(map).forEach(([k, id]) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('active', k === state.activeTab);
    });
    document.getElementById('sideContent').classList.toggle('is-hidden', state.activeTab === null);
  }

  function switchTab(tab, shouldScroll = true, forceOpen = false) {
    if (!state.panelOpen) {
      state.panelOpen = true; syncPanelCollapse();
    }
    if (tab === 'object' && state.activeTab !== 'object' && !forceOpen) {
      state.selectedId = null; state.selectedTrail = [];
    }
    if (!forceOpen && tab === 'object' && state.activeTab === 'object' && state.selectedId) {
      state.selectedId = null; state.selectedTrail = []; renderSidePanel(); return;
    }
    if (!forceOpen && state.activeTab === tab) {
      state.activeTab = null; syncTabButtons(); return;
    }

    state.activeTab = tab;
    if (tab === 'iss' && state.issSat) {
      state.selectedId = state.issSat.id;
      const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
      updateSelectedTrail(getSimNow(), observerGd, state.issSat);
    }
    syncTabButtons();
    renderSidePanel();
    if (shouldScroll) document.getElementById('sidePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderSidePanel() {
    if (!state.activeTab) return;
    if (state.activeTab === 'iss') renderIssTab();
    else if (state.activeTab === 'starlink') renderStarlinkTab();
    else if (state.activeTab === 'voyager') renderVoyagerTab();
    else if (state.activeTab === 'launches') renderLaunchesTab();
    else if (state.activeTab === 'alerts') renderAlertsTab();
    else if (state.activeTab === 'solar') renderSolarTab();
    else if (state.activeTab === 'moon') renderMoonTab();
    else if (state.activeTab === 'telescopes') renderTelescopesTab();
    else if (state.activeTab === 'news') renderNewsTab();
    else renderObjectTab();
  }

  function renderSatelliteDetails(selected, allowBackToList) {
    const box = document.getElementById('sideContent');
    const now = getSimNow(), live = propagateSingleSat(selected, now);
    const isDark = getSunLookAngles(now, { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm }, satellite.gstime(now)).elevDeg < -4;
    const info = selected.info, planeRatio = live ? Math.round(live.speedKmh / 900) : 30;

    let statusBadge = `<span class="badge badge-shadow">Za obzorjem</span>`;
    if (live && live.elevDeg >= 5 && live.sunlit && isDark) statusBadge = `<span class="badge badge-visible">✨ Vidno zdaj!</span>`;
    else if (live && live.elevDeg >= 2 && live.sunlit) statusBadge = `<span class="badge badge-sunlit">☀️ Obsijan s Soncem</span>`;
    else if (live && live.elevDeg >= 2) statusBadge = `<span class="badge badge-shadow">🌑 V Zemljini senci</span>`;

    box.innerHTML = `
      <div class="sat-header">
        <div>
          <div class="sat-title">${info.emoji} ${selected.name}</div>
          <div class="sat-sub">${info.typeLabel} · NORAD #${selected.id}</div>
        </div>
        ${statusBadge}
      </div>
      <div class="photo-box" id="photoBox"><span style="font-size:0.82rem; color:var(--muted);">Iščem fotografijo...</span></div>
      <div class="kid-box">
        <strong>Kaj je to?</strong>${info.what}
        <div class="fun-fact">💡 <em>Ali veš?</em> ${info.fact}</div>
      </div>
      <div class="metrics">
        <div class="metric">
          <div class="metric-label">Hitrost</div>
          <div class="metric-val">${live ? Math.round(live.speedKmh).toLocaleString('sl-SI') + ' km/h' : '~27.500 km/h'}</div>
          <div class="metric-hint">Pribl. ${planeRatio}× hitreje od letala ✈️</div>
        </div>
        <div class="metric">
          <div class="metric-label">Višina nad Zemljo</div>
          <div class="metric-val" id="liveAltKm">${live ? Math.round(live.altKm).toLocaleString('sl-SI') + ' km' : '—'}</div>
          <div class="metric-hint">Vesolje se začne pri 100 km</div>
        </div>
        <div class="metric">
          <div class="metric-label">Kje na nebu? (v živo)</div>
          <div class="metric-val" id="liveSkyAngle">${live ? (live.elevDeg >= 0 ? `${azimuthToCompass(live.azDeg)} (${live.azDeg.toFixed(1)}°) · ${live.elevDeg.toFixed(1)}°` : `Za obzorjem (${live.elevDeg.toFixed(0)}°)`) : '—'}</div>
          <div class="metric-hint">${live && live.elevDeg < 0 ? `Trenutno nad ${live.latDeg.toFixed(0)}°, ${live.lonDeg.toFixed(0)}°` : '0° = obzorje, 90° = nad glavo'}</div>
        </div>
        <div class="metric">
          <div class="metric-label">Oddaljenost</div>
          <div class="metric-val" id="liveRangeKm">${live ? Math.round(live.rangeKm).toLocaleString('sl-SI') + ' km' : '—'}</div>
          <div class="metric-hint">${live && live.elevDeg < 0 ? 'Skozi Zemljo (druga stran)' : 'Zračna črta do tebe'}</div>
        </div>
      </div>
      <div class="passes-box" id="passesBox">
        <div class="passes-title">🌙 Kdaj ga spet vidim na nočnem nebu?</div>
        <div style="font-size:0.82rem; color:var(--muted);">Računam prehode za naslednjih 7 dni...</div>
      </div>
      ${allowBackToList ? `<div style="margin-top:10px; text-align:right;"><button id="clearSelBtn" class="btn-sm">← Nazaj na seznam</button></div>` : ''}
    `;

    if (allowBackToList) {
      document.getElementById('clearSelBtn').addEventListener('click', () => {
        state.selectedId = null; state.selectedTrail = []; renderSidePanel();
      });
    }

    fetchWikiPhoto(info.wikiQuery).then(photo => {
      const pBox = document.getElementById('photoBox');
      if (!pBox || (state.activeTab !== 'object' && state.activeTab !== 'iss') || state.selectedId !== selected.id) return;
      pBox.innerHTML = photo
        ? `<img src="${photo.url}" alt="${selected.name}" /><span class="photo-caption">${photo.title}</span>`
        : `<div style="text-align:center; color:var(--muted); font-size:0.85rem;">🛸 Ni fotografije na Wikipediji</div>`;
    });

    setTimeout(() => {
      const pBox = document.getElementById('passesBox');
      if (!pBox || (state.activeTab !== 'object' && state.activeTab !== 'iss') || state.selectedId !== selected.id) return;
      const passes = computeNextVisiblePasses(selected);
      if (passes.length === 0) {
        pBox.innerHTML = `<div class="passes-title">🌙 Naslednji vidni prehodi</div><div style="font-size:0.82rem; color:var(--muted);">V naslednjih 7 dneh ni ugodnega večernega/jutranjega prehoda.</div>`;
      } else {
        pBox.innerHTML = `
          <div class="passes-title">🌙 Naslednji vidni prehodi (7 dni)</div>
          ${passes.map((p, i) => `
            <div class="pass-row">
              <div>
                <strong>${formatDayLabel(p.start)}</strong> · ${formatTime(p.start)} – ${formatTime(p.end)}
                <div style="font-size:0.75rem; color:var(--muted);">🧭 Proti ${compassFullName(p.startDir)} (${p.startDir} → ${p.endDir}) · maks. ${p.maxElev}°</div>
              </div>
              <button class="btn-sm" data-calidx="${i}" title="Dodaj opomnik v koledar">📅</button>
            </div>
          `).join('')}
        `;
        pBox.querySelectorAll('[data-calidx]').forEach(btn => {
          btn.addEventListener('click', () => {
            const p = passes[Number(btn.dataset.calidx)];
            downloadIcsEvent(`🛰️ Prelet ${selected.name} (${p.maxElev}°)`, p.start, p.end,
              `Opazuj ${selected.name} od ${formatTime(p.start)} do ${formatTime(p.end)}. Poglej proti ${compassFullName(p.startDir)} (${p.startDir} → ${p.endDir}), maks. ${p.maxElev}°.`, `prelet-${selected.id}.ics`);
          });
        });
      }
    }, 20);
  }

  function renderIssTab() {
    const box = document.getElementById('sideContent');
    if (!state.issSat) { box.innerHTML = `<div class="inspector-empty"><p>Nalagam podatke za ISS...</p></div>`; return; }
    state.selectedId = state.issSat.id;
    renderSatelliteDetails(state.issSat, false);
  }

  function renderObjectTab() {
    const box = document.getElementById('sideContent');
    const selected = state.satellites.find(s => s.id === state.selectedId);

    if (!selected) {
      const sorted = [...state.livePositions].sort((a, b) => {
        if (a.nakedEyeNow && !b.nakedEyeNow) return -1;
        if (b.nakedEyeNow && !a.nakedEyeNow) return 1;
        if (a.layerCat === 'station' && b.layerCat !== 'station') return -1;
        if (b.layerCat === 'station' && a.layerCat !== 'station') return 1;
        return b.elevDeg - a.elevDeg;
      }).slice(0, 6);

      const issIconSvg = `<svg class="iss-mini-svg" style="width:24px; height:15px;" viewBox="0 0 36 22" fill="none" aria-hidden="true"><line x1="2" y1="11" x2="34" y2="11" stroke="#f472b6" stroke-width="2.2"/><rect x="4" y="3" width="4" height="16" rx="1" fill="#fbcfe8"/><rect x="10" y="5" width="3" height="12" rx="1" fill="#f9a8d4"/><rect x="23" y="5" width="3" height="12" rx="1" fill="#f9a8d4"/><rect x="28" y="3" width="4" height="16" rx="1" fill="#fbcfe8"/><rect x="15.5" y="7" width="5" height="8" rx="1.5" fill="#f472b6"/></svg>`;
      const listTitle = state.filterMode === 'visible'
        ? `✨ Vidni s prostim očesom zdaj (${sorted.length})`
        : `🛰️ Trenutno najvišje nad tabo (${sorted.length})`;
      const listHint = state.filterMode === 'visible'
        ? 'Ti objekti so prav zdaj obsijani s Soncem v temi – stopi ven in poglej!'
        : '✨ = viden zdaj na nebu · ☀️ = podnevi (s prostim očesom neviden) · 🌑 = ponoči v senci';

      box.innerHTML = `
        <div class="inspector-empty">
          <div style="font-size:2.1rem; margin-bottom:6px;">🔭</div>
          <h2>Kaj se premika po nebu?</h2>
          <p>Klikni na ikono na radarju za podrobnosti, sliko in napoved prehodov. Vklopi <strong>⏩ 20×</strong>, da takoj vidiš gibanje!</p>
          ${state.issSat ? `<button class="active-pink btn-iss-jump" id="jumpIssBtn">${issIconSvg}<span>Poglej Vesoljsko postajo (ISS)</span></button>` : ''}
          <div class="quick-list">
            <div class="quick-list-title">${listTitle}</div>
            <div class="quick-list-hint">${listHint}</div>
            ${sorted.length === 0
              ? `<p style="font-size:0.84rem; color:var(--muted);">${state.satellites.length ? 'S tem filtrom ni vidnega objekta. Preklopi na "🛰️ Vsi".' : 'Nalagam orbite...'}</p>`
              : sorted.map(s => {
                const dir = azimuthToCompass(s.azDeg);
                const visIcon = s.nakedEyeNow ? '✨' : (s.sunlit ? '☀️' : '🌑');
                return `
                  <button class="quick-item" data-satid="${s.id}">
                    <span>${s.info.emoji} <strong>${s.name}</strong></span>
                    <span style="font-size:0.76rem; color:var(--muted); text-align:right;">${visIcon} Poglej proti ${compassFullName(dir)} (${dir}) · ${s.elevDeg.toFixed(1)}°</span>
                  </button>
                `;
              }).join('')}
          </div>
        </div>
      `;
      box.querySelectorAll('[data-satid]').forEach(btn => btn.addEventListener('click', () => selectSatellite(btn.dataset.satid, false)));
      const issBtn = document.getElementById('jumpIssBtn');
      if (issBtn && state.issSat) issBtn.addEventListener('click', () => switchTab('iss', false, true));
      return;
    }

    renderSatelliteDetails(selected, true);
  }

  // === ZAVIHEK: STARLINK ===
  async function renderStarlinkTab() {
    const box = document.getElementById('sideContent');
    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">🚂 Analiziram Starlink orbite in iščem nizke vlakce...</div>`;
    try {
      if (!state.starlinkSummary) {
        const fetched = await fetchCelesTrakGroup('starlink');
        const records = fetched.records;
        const totalCount = state.starlinkAllRecords?.length || fetched.totalCount || state.starlinkTotalCount || records.length;
        const lowBatch = records.filter(r => (r.MEAN_MOTION || 0) > 15.52).sort((a, b) => (b.MEAN_MOTION || 0) - (a.MEAN_MOTION || 0));
        const trains = [];
        for (const r of lowBatch) {
          const raan = r.RA_OF_ASC_NODE || 0;
          let grp = trains.find(t => Math.abs(t.raan - raan) < 6);
          if (!grp) { grp = { raan, sats: [], lead: r }; trains.push(grp); }
          grp.sats.push(r);
        }
        trains.sort((a, b) => b.sats.length - a.sats.length);
        let trainPass = null, leadSatObj = null;
        if (trains.length > 0 && trains[0].sats.length >= 2) {
          try {
            leadSatObj = { id: String(trains[0].lead.NORAD_CAT_ID), name: trains[0].lead.OBJECT_NAME, satrec: satellite.json2satrec(trains[0].lead) };
            trainPass = computeNextVisiblePasses(leadSatObj)[0] || null;
          } catch (_) {}
        }
        state.starlinkSummary = { totalCount, lowCount: lowBatch.length, topTrain: trains[0] || null, trainPass, leadSatObj };
      }

      if (state.activeTab !== 'starlink') return;
      const sum = state.starlinkSummary;
      let trainLiveNow = false;
      if (sum.leadSatObj) {
        const now = getSimNow(), liveLead = propagateSingleSat(sum.leadSatObj, now);
        const isDark = getSunLookAngles(now, { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm }, satellite.gstime(now)).elevDeg < -4;
        if (liveLead && liveLead.elevDeg >= 5 && liveLead.sunlit && isDark) trainLiveNow = true;
      }

      const trainHtml = sum.topTrain && sum.topTrain.sats.length >= 2
        ? `<div class="info-block" style="border-color:rgba(52,211,153,0.45); background:rgba(52,211,153,0.06);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
              <strong style="color:var(--green);">🚂 V ORBITI JE SVEŽ NIZKI STARLINK VLAK</strong>
              <span class="badge ${trainLiveNow ? 'badge-visible' : 'badge-hot'}">${trainLiveNow ? '✨ PRAV ZDAJ!' : `${sum.topTrain.sats.length} satelitov`}</span>
            </div>
            <p style="font-size:0.82rem; color:#cbd5e1; margin-bottom:8px;">
              ${trainLiveNow
                ? `Ta skupina ravno zdaj leti nad nami v mraku! (vodilni: <strong>${sum.topTrain.lead.OBJECT_NAME}</strong>)`
                : `V nižji orbiti (&lt;420 km) kroži okrog Zemlje sveža skupina satelitov (vodilni: <strong>${sum.topTrain.lead.OBJECT_NAME}</strong>). Trenutno je na drugem delu planeta.`}
            </p>
            ${sum.trainPass
              ? `<div style="font-size:0.84rem; margin-bottom:8px;">
                  🌙 <strong>Naslednji viden prelet nad nami:</strong> ${formatDayLabel(sum.trainPass.start)} ob <strong>${formatTime(sum.trainPass.start)}</strong> (${formatRelativeTime(sum.trainPass.start)})<br>
                  <span style="font-size:0.78rem; color:var(--muted);">🧭 Poglej proti ${compassFullName(sum.trainPass.startDir)} (${sum.trainPass.startDir} → ${sum.trainPass.endDir}) · maks. ${sum.trainPass.maxElev}°</span>
                 </div>
                 <button class="btn-sm active-green" id="calTrainBtn">📅 Shrani opomnik za vlakec</button>`
              : `<div style="font-size:0.8rem; color:var(--muted);">V naslednjih 7 dneh ta skupina nima ugodnega mraka nad tvojo lokacijo.</div>`}
          </div>`
        : `<div class="info-block"><strong style="color:var(--accent); display:block; margin-bottom:4px;">🚂 Trenutno ni strnjenega nizkega vlakca</strong><p style="font-size:0.81rem; color:var(--muted);">Starlink vlakec je najlepše viden 1–4 dni po izstrelitvi, ko so sateliti pod 400 km.</p></div>`;

      box.innerHTML = `
        <div class="photo-box" id="starlinkPhotoBox"><span style="font-size:0.82rem; color:var(--muted);">Nalagam fotografijo Starlink...</span></div>
        <div class="kid-box"><strong>Kaj je Starlink vlakec?</strong>SpaceX občasno izstreli ~20–24 internetnih satelitov hkrati. Prve dni po izstrelitvi letijo v svetleči vrsti kot biseri na vrvici, potem pa se razpršijo po svojih orbitah.</div>
        <div class="metrics">
          <div class="metric"><div class="metric-label">Aktivnih Starlinkov</div><div class="metric-val">${sum.totalCount.toLocaleString('sl-SI')}</div></div>
          <div class="metric"><div class="metric-label">V nizki orbiti (&lt;420 km)</div><div class="metric-val">${sum.lowCount}</div></div>
        </div>
        ${trainHtml}
        <button class="active" id="focusStarlinkBtn" style="width:100%; padding:10px;">🚂 Na radarju poudari samo Starlinke</button>
      `;

      fetchWikiPhoto(STARLINK_PHOTO).then(photo => {
        const pBox = document.getElementById('starlinkPhotoBox');
        if (!pBox || state.activeTab !== 'starlink') return;
        pBox.innerHTML = photo
          ? `<img src="${photo.url}" alt="SpaceX Starlink v orbiti" /><span class="photo-caption">SpaceX / Wikimedia Commons</span>`
          : `<div style="text-align:center; color:var(--muted); font-size:0.85rem;">🚂 SpaceX Starlink</div>`;
      });

      document.getElementById('focusStarlinkBtn').addEventListener('click', () => {
        state.layers = { stations: false, sat: false, starlink: true, debris: false };
        syncLayerButtons(); recomputePositions();
      });

      const calTrain = document.getElementById('calTrainBtn');
      if (calTrain && sum.trainPass) {
        calTrain.addEventListener('click', () => {
          const p = sum.trainPass;
          downloadIcsEvent(`🚂 Možni Starlink vlakec (${p.maxElev}°)`, p.start, p.end,
            `Poglej proti ${compassFullName(p.startDir)} (${p.startDir} → ${p.endDir}), maks. ${p.maxElev}°.`, 'starlink-vlakec.ics');
        });
      }
    } catch (err) {
      const msg = String(err?.message || '');
      const isRateLimit = err?.status === 403 || err?.status === 429 || msg.toLowerCase().includes('not updated');
      const wrap = document.createElement('div');
      wrap.className = 'info-block';
      wrap.style.borderColor = isRateLimit ? 'rgba(251,191,36,0.45)' : 'rgba(248,113,113,0.45)';
      wrap.style.background = isRateLimit ? 'rgba(251,191,36,0.08)' : '';
      wrap.style.color = isRateLimit ? 'var(--gold)' : 'var(--danger)';
      const title = document.createElement('strong');
      title.style.display = 'block';
      title.style.marginBottom = '4px';
      title.textContent = isRateLimit
        ? '⏳ Omejitev strežnika CelesTrak (ni napaka aplikacije)'
        : 'Napaka pri nalaganju Starlink podatkov.';
      const note = document.createElement('span');
      note.style.fontSize = '0.78rem';
      note.style.color = '#cbd5e1';
      note.textContent = isRateLimit
        ? 'Strežnik CelesTrak začasno omejuje ponovni prenos podatkov Starlink (dovoljeno enkrat na 2 uri z istega IP-naslova). Podatki se bodo znova naložili, ko omejitev poteče.'
        : (msg || 'Preveri internetno povezavo in poskusi znova.');
      wrap.appendChild(title);
      wrap.appendChild(note);
      box.replaceChildren(wrap);
    }
  }

  async function renderLaunchesTab() {
    const box = document.getElementById('sideContent');
    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">🚀 Nalagam prihajajoče izstrelitve raket...</div>`;
    try {
      const cacheKey = 'nebesni_radar_ll2_upcoming_v1';
      let launches = state.launchesCache;
      if (!launches) {
        try { const raw = localStorage.getItem(cacheKey); if (raw) { const p = JSON.parse(raw); if (Date.now() - p.ts < 3600000) launches = p.data; } } catch (_) {}
      }
      if (!launches) {
        const res = await fetch('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=8');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        launches = (await res.json()).results || [];
        state.launchesCache = launches;
        try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: launches })); } catch (_) {}
      }
      if (state.activeTab !== 'launches') return;
      box.innerHTML = `
        <div class="kid-box"><strong>Prenos izstrelitev v živo</strong>Spremljaj izstrelitve raket SpaceX Falcon 9, Starship, NASA in ESA (zgodovinska Falcon 1 je upokojena od 2009).</div>
        ${launches.map((l, idx) => {
          const net = new Date(l.net), provider = l.launch_service_provider?.name || 'Vesoljska agencija';
          const pad = l.pad?.location?.name || '', statusName = l.status?.abbrev || 'TBD';
          const ytQuery = encodeURIComponent(`${l.name} live launch`);
          return `
            <div class="event-card">
              <div class="event-top">
                <div class="event-title">🚀 ${l.name}</div>
                <span class="badge ${statusName === 'Go' ? 'badge-hot' : 'badge-sunlit'}">${statusName}</span>
              </div>
              <div class="event-meta">📅 ${formatDayLabel(net)} ob ${formatTime(net)} (${formatRelativeTime(net)}) · ${provider}</div>
              <div class="event-desc">${l.mission?.description ? l.mission.description.slice(0, 150) + '...' : 'Izstrelitev v orbito.'}<br><small style="color:var(--muted);">📍 ${pad}</small></div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <a href="https://www.youtube.com/results?search_query=${ytQuery}" target="_blank" rel="noopener" style="text-decoration:none;"><button type="button" class="btn-sm active">📺 Poišči prenos (YouTube)</button></a>
                <button class="btn-sm" data-launchidx="${idx}">📅 Opomnik</button>
              </div>
            </div>
          `;
        }).join('')}
      `;
      box.querySelectorAll('[data-launchidx]').forEach(btn => {
        btn.addEventListener('click', () => {
          const l = launches[Number(btn.dataset.launchidx)], st = new Date(l.net), en = new Date(st.getTime() + 45 * 60000);
          downloadIcsEvent(`🚀 Izstrelitev: ${l.name}`, st, en, `${l.launch_service_provider?.name || ''} · ${l.pad?.location?.name || ''}`, `izstrelitev-${l.id.slice(0,8)}.ics`);
        });
      });
    } catch (_) {
      box.innerHTML = `<div class="info-block" style="color:var(--danger);">Podatki o izstrelitvah trenutno niso dosegljivi. Poskusi pozneje.</div>`;
    }
  }

  function getImpactNote(diamMaxM) {
    if (diamMaxM < 20) return 'Velikost avtobusa/hiše – ob vstopu bi zgorel visoko v atmosferi kot svetel meteor brez škode na tleh.';
    if (diamMaxM < 60) return 'Velikost zgradbe – podobno kot dogodek v Čeljabinsku (2013): močan zvočni udar v ozračju.';
    if (diamMaxM < 150) return 'Velikost nogometnega igrišča – lahko bi povzročil lokalno škodo v radiju nekaj deset km.';
    return 'Večji asteroid – planetarna obramba NASA budno spremlja njegovo orbito desetletja vnaprej.';
  }

  async function renderAlertsTab() {
    const box = document.getElementById('sideContent');
    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">⚠️ Povezujem se z NASA bazo bližnjih asteroidov...</div>`;
    try {
      const today = new Date(), end = new Date(today.getTime() + 3 * 86400000);
      const fmt = d => d.toISOString().slice(0, 10), cacheKey = `nebesni_radar_nasa_neo_${fmt(today)}`;
      let neos = state.neoCache;
      if (!neos) {
        try { const raw = localStorage.getItem(cacheKey); if (raw) { const p = JSON.parse(raw); if (Date.now() - p.ts < 6 * 3600000) neos = p.data; } } catch (_) {}
      }
      if (!neos) {
        const res = await fetch(`https://api.nasa.gov/neo/rest/v1/feed?start_date=${fmt(today)}&end_date=${fmt(end)}&api_key=DEMO_KEY`);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const flat = Object.values((await res.json()).near_earth_objects || {}).flat();
        neos = flat.sort((a, b) => parseFloat(a.close_approach_data?.[0]?.miss_distance?.kilometers || 1e12) - parseFloat(b.close_approach_data?.[0]?.miss_distance?.kilometers || 1e12)).slice(0, 8);
        state.neoCache = neos;
        try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: neos })); } catch (_) {}
      }
      if (state.activeTab !== 'alerts') return;
      box.innerHTML = `
        <div class="kid-box"><strong>⚠️ Space Alert: Bližnji mimoleti (3 dni)</strong>Uradni NASA podatki o asteroidih mimo Zemlje. <em>1 LD = 384.400 km (razdalja do Lune).</em></div>
        ${neos.map(n => {
          const app = n.close_approach_data?.[0] || {};
          const missKm = Math.round(parseFloat(app.miss_distance?.kilometers || 0));
          const missLd = parseFloat(app.miss_distance?.lunar || 0).toFixed(1);
          const speedKmh = Math.round(parseFloat(app.relative_velocity?.kilometers_per_hour || 0));
          const dMin = Math.round(n.estimated_diameter?.meters?.estimated_diameter_min || 0);
          const dMax = Math.round(n.estimated_diameter?.meters?.estimated_diameter_max || 0);
          const isHaz = n.is_potentially_hazardous_asteroid;
          return `
            <div class="event-card">
              <div class="event-top">
                <div class="event-title">☄️ ${n.name.replace(/[()]/g, '')}</div>
                <span class="badge ${isHaz ? 'badge-danger' : 'badge-hot'}">${isHaz ? '⚠️ Pozor (PHA)' : '✓ Varen mimolet'}</span>
              </div>
              <div class="event-meta">📅 Najbližje: ${app.close_approach_date_full || app.close_approach_date}</div>
              <div style="font-size:0.81rem; margin-bottom:5px;">
                📏 Najmanjša razdalja: <strong>${missKm.toLocaleString('sl-SI')} km</strong> (${missLd}× do Lune)<br>
                📐 Velikost: <strong>${dMin}–${dMax} m</strong> · ⚡ Hitrost: <strong>${speedKmh.toLocaleString('sl-SI')} km/h</strong>
              </div>
              <div style="font-size:0.77rem; color:var(--muted);">💥 <em>Morebiten trk:</em> ${getImpactNote(dMax)}</div>
            </div>
          `;
        }).join('')}
      `;
    } catch (_) {
      box.innerHTML = `<div class="info-block" style="color:var(--danger);">NASA NeoWs API je trenutno zaseden. Poskusi pozneje.</div>`;
    }
  }

  function fluxToFlareClass(flux) {
    if (!flux || flux <= 0) return 'Miren';
    if (flux < 1e-7) return `A${(flux / 1e-8).toFixed(1)}`;
    if (flux < 1e-6) return `B${(flux / 1e-7).toFixed(1)}`;
    if (flux < 1e-5) return `C${(flux / 1e-6).toFixed(1)}`;
    if (flux < 1e-4) return `M${(flux / 1e-5).toFixed(1)}`;
    return `X${(flux / 1e-4).toFixed(1)}`;
  }

  async function fetchSolarLive() {
    if (state.solarCache && Date.now() - state.solarCache.ts < 15 * 60 * 1000) return state.solarCache.data;
    const [windRes, scaleRes, xrayRes] = await Promise.allSettled([
      fetch('https://services.swpc.noaa.gov/products/summary/solar-wind-speed.json').then(r => r.json()),
      fetch('https://services.swpc.noaa.gov/products/noaa-scales.json').then(r => r.json()),
      fetch('https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json').then(r => r.json())
    ]);
    let windKms = (windRes.status === 'fulfilled' && windRes.value?.WindSpeed) ? Number(windRes.value.WindSpeed) : null;
    let gScale = 0, rScale = 0;
    if (scaleRes.status === 'fulfilled' && scaleRes.value?.['0']) {
      gScale = Number(scaleRes.value['0'].G?.Scale || 0); rScale = Number(scaleRes.value['0'].R?.Scale || 0);
    }
    let maxFlareLabel = 'Ni podatka', maxFlux = 0;
    if (xrayRes.status === 'fulfilled' && Array.isArray(xrayRes.value)) {
      for (const row of xrayRes.value) { if (row.energy === '0.1-0.8nm' && row.flux > maxFlux) maxFlux = row.flux; }
      if (maxFlux > 0) maxFlareLabel = fluxToFlareClass(maxFlux);
    }
    const out = { windKms, gScale, rScale, maxFlareLabel, maxFlux };
    state.solarCache = { ts: Date.now(), data: out };
    return out;
  }

  async function renderSolarTab() {
    const box = document.getElementById('sideContent');
    state.solarFactIdx = (state.solarFactIdx + 1) % SOLAR_FACTS.length;
    const fact = SOLAR_FACTS[state.solarFactIdx];

    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">☀️ Merim sončni veter in izbruhe v živo (NASA / NOAA)...</div>`;
    const solar = await fetchSolarLive().catch(() => ({ windKms: null, gScale: 0, rScale: 0, maxFlareLabel: 'B/C', maxFlux: 0 }));
    if (state.activeTab !== 'solar') return;

    let alertBadge = `<span class="badge badge-hot">🟢 Mirno</span>`;
    let alertHtml = `<div class="info-block" style="border-color:rgba(52,211,153,0.4); background:rgba(52,211,153,0.06);"><strong style="color:var(--green);">🟢 Sonce je danes mirno</strong><p style="font-size:0.81rem; color:#cbd5e1; margin-top:2px;">Ni močnejših sončnih neviht – sateliti in GPS delujejo brez motenj.</p></div>`;
    if (solar.gScale >= 3) {
      alertBadge = `<span class="badge badge-danger">🚨 Nevihta G${solar.gScale}!</span>`;
      alertHtml = `<div class="info-block" style="border-color:rgba(248,113,113,0.55); background:rgba(248,113,113,0.12);"><strong style="color:var(--danger);">🚨 MOČNA SONČNA NEVIHTA (G${solar.gScale})!</strong><p style="font-size:0.81rem; color:#fecaca; margin-top:2px;">Če bo ponoči jasno nebo, poglej proti severu – obstaja možnost za severni sij tudi v Sloveniji!</p></div>`;
    } else if (solar.gScale >= 1 || solar.rScale >= 1 || solar.maxFlux >= 1e-5) {
      alertBadge = `<span class="badge badge-visible">⚡ Povečana aktivnost</span>`;
      alertHtml = `<div class="info-block" style="border-color:rgba(251,191,36,0.45); background:rgba(251,191,36,0.08);"><strong style="color:var(--gold);">⚡ Sonce je bolj živahno!</strong><p style="font-size:0.81rem; color:#fde68a; margin-top:2px;">Zaznan močnejši izbruh (${solar.maxFlareLabel}) ali blaga magnetna nevihta (G${solar.gScale}).</p></div>`;
    }

    const windSpeedText = solar.windKms ? `${solar.windKms} km/s` : '~400 km/s';
    const windKmhText = solar.windKms ? `Pribl. ${(solar.windKms * 3600 / 1e6).toFixed(2)} mio km/h` : '~1,4 mio km/h';

    box.innerHTML = `
      <div class="sat-header">
        <div>
          <div class="sat-title">☀️ Sonce &amp; Izbruhi</div>
          <div class="sat-sub">Vesoljsko vreme v živo · NASA SDO &amp; NOAA</div>
        </div>
        ${alertBadge}
      </div>
      <div class="photo-box" id="solarPhotoBox">
        <img src="https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_0304.jpg" id="sdoLiveImg" alt="Sonce v živo" />
        <span class="photo-caption">NASA SDO: Sonce v živo (304 Å)</span>
      </div>
      ${alertHtml}
      <div class="kid-box"><strong>Kaj je sončni izbruh (Solar Flare)?</strong>Naše Sonce ni mirna ognjena krogla, ampak velikanski magnetni kotel. Ko se magnetne silnice na njem pretrgajo, sprostijo ogromen blisk energije in včasih izstrelijo vroč oblak delcev proti Zemlji!</div>
      <div class="did-you-know">
        <div class="dyk-top">
          <span class="dyk-label">💡 Ali ste vedeli?</span>
          <button type="button" class="btn-xs" id="nextSolarFactBtn">🎲 Novo vprašanje</button>
        </div>
        <div class="dyk-q" id="solarFactQ">${fact.q}</div>
        <div class="dyk-a" id="solarFactA">${fact.a}</div>
      </div>
      <div class="metrics">
        <div class="metric"><div class="metric-label">Oddaljenost od Zemlje</div><div class="metric-val">149,6 mio km</div><div class="metric-hint">Svetloba potuje 8 min 20 s</div></div>
        <div class="metric"><div class="metric-label">Temperatura Sonca</div><div class="metric-val">~5.500 °C</div><div class="metric-hint">V jedru kar 15 milijonov °C!</div></div>
        <div class="metric"><div class="metric-label">Sončni veter (v živo)</div><div class="metric-val">${windSpeedText}</div><div class="metric-hint">${windKmhText} (izbruh do 3.000 km/s)</div></div>
        <div class="metric"><div class="metric-label">Najmočnejši izbruh (24h)</div><div class="metric-val">${solar.maxFlareLabel}</div><div class="metric-hint">Lestvica: A, B, C, M, X (najmočnejši)</div></div>
      </div>
      <div class="passes-box">
        <div class="passes-title">🔥 Največji pretekli sončni dogodki</div>
        <div class="pass-row"><div><strong>19. januar 2026 · Izbruh X1.9 &amp; G4 nevihta</strong><div style="font-size:0.75rem; color:var(--muted);">Močan izbruh je sprožil čudovit rdeč in zelen severni sij, viden tudi nad Slovenijo!</div></div></div>
        <div class="pass-row"><div><strong>10. maj 2024 · Zgodovinska supernevihta G5</strong><div style="font-size:0.75rem; color:var(--muted);">Najmočnejša nevihta v 20 letih – severni sij je zasijal nad vso Slovenijo in celo Mehiko.</div></div></div>
        <div class="pass-row"><div><strong>1859 · Carringtonov dogodek (rekorder)</strong><div style="font-size:0.75rem; color:var(--muted);">Najmočnejša nevihta v zgodovini: v telegrafih so švigale iskre, severni sij pa se je videl na Karibih.</div></div></div>
      </div>
    `;

    const sdoImg = document.getElementById('sdoLiveImg');
    if (sdoImg) {
      sdoImg.onerror = () => {
        fetchWikiPhoto('File:Magnificent_CME_Erupts_on_the_Sun_-_August_31.jpg').then(photo => {
          const pBox = document.getElementById('solarPhotoBox');
          if (photo && pBox) pBox.innerHTML = `<img src="${photo.url}" alt="Sončni izbruh" /><span class="photo-caption">NASA SDO: Sončni izbruh</span>`;
        });
      };
    }

    document.getElementById('nextSolarFactBtn').addEventListener('click', () => {
      state.solarFactIdx = (state.solarFactIdx + 1) % SOLAR_FACTS.length;
      const f = SOLAR_FACTS[state.solarFactIdx];
      document.getElementById('solarFactQ').textContent = f.q;
      document.getElementById('solarFactA').textContent = f.a;
    });
  }

  function renderMoonTab() {
    const box = document.getElementById('sideContent');
    state.moonFactIdx = (state.moonFactIdx + 1) % MOON_FACTS.length;
    const fact = MOON_FACTS[state.moonFactIdx];

    const now = new Date(), moon = getMoonPhaseInfo(now);
    const distKm = Math.round(getMoonDistanceKm(now)), lightSec = (distKm / 299792.458).toFixed(2);
    const nextFull = getNextFullMoon(now), nextFullEnd = new Date(nextFull.getTime() + 60 * 60000);
    const fullDateShort = nextFull.toLocaleDateString('sl-SI', { day: 'numeric', month: 'numeric' }), fullTimeShort = formatTime(nextFull);
    const isDecSupermoon = nextFull.getFullYear() === 2026 && nextFull.getMonth() === 11 && nextFull.getDate() === 24;

    box.innerHTML = `
      <div class="sat-header" style="margin-bottom:8px;">
        <div><div class="sat-title">${moon.emoji} Luna</div><div class="sat-sub">Zemljin naravni satelit</div></div>
      </div>
      <div class="moon-pill-bar">
        <span class="badge badge-sunlit">${moon.emoji} Faza: ${moon.shortName}</span>
        <span class="badge badge-visible">🌕 Polna: ${fullDateShort} (${fullTimeShort})</span>
        <span class="badge ${moon.illum >= 85 ? 'badge-visible' : 'badge-shadow'}">💡 ${moon.illum}% osvetljena</span>
      </div>
      <div class="photo-box" id="moonPhotoBox"><span style="font-size:0.82rem; color:var(--muted);">Nalagam fotografijo Lune...</span></div>
      <div class="kid-box"><strong>Naša najbližja vesoljska soseda</strong>Luna nima svoje svetlobe – sveti zato, ker kot velikansko ogledalo odbija sončno svetlobo. Povzroča plimo in oseko v oceanih ter je edino vesoljsko telo poleg Zemlje, po katerem so hodili ljudje!</div>
      <div class="did-you-know">
        <div class="dyk-top"><span class="dyk-label">💡 Ali ste vedeli?</span><button type="button" class="btn-xs" id="nextMoonFactBtn">🎲 Novo vprašanje</button></div>
        <div class="dyk-q" id="moonFactQ">${fact.q}</div><div class="dyk-a" id="moonFactA">${fact.a}</div>
      </div>
      <div class="metrics">
        <div class="metric"><div class="metric-label">Oddaljenost zdaj</div><div class="metric-val">${distKm.toLocaleString('sl-SI')} km</div><div class="metric-hint">Svetloba potuje le ${lightSec} s</div></div>
        <div class="metric"><div class="metric-label">Naslednja polna luna</div><div class="metric-val">${formatDayLabel(nextFull)} · ${fullTimeShort}</div><div class="metric-hint">${isDecSupermoon ? '🎄 Božična Superluna (~356.740 km!)' : formatRelativeTime(nextFull)}</div></div>
        <div class="metric"><div class="metric-label">Premer Lune</div><div class="metric-val">3.474 km</div><div class="metric-hint">Pribl. četrtina velikosti Zemlje</div></div>
        <div class="metric"><div class="metric-label">Starost v luninem mesecu</div><div class="metric-val">${moon.ageDays.toFixed(1)} dni</div><div class="metric-hint">Cel cikel traja 29,5 dni</div></div>
      </div>
      <div class="passes-box">
        <div class="passes-title" style="display:flex; justify-content:space-between; align-items:center;">
          <span>🌑 Naslednji mrki (vidni v Sloveniji)</span>
          <button class="btn-xs active" id="calFullMoonBtn">📅 Polna luna</button>
        </div>
        <div class="pass-row"><div><strong>20.–21. februar 2027 · Polsenčni Lunin mrk</strong><div style="font-size:0.75rem; color:var(--muted);">Vrh ob 00:12 ponoči. Polna luna bo potovala skozi zunanjo Zemljino senco in rahlo potemnela.</div></div><span class="badge badge-sunlit">Lunin</span></div>
        <div class="pass-row"><div><strong>2. avgust 2027 · Delni Sončev mrk (~50%)</strong><div style="font-size:0.75rem; color:var(--muted);">Dopoldne bo Luna v Sloveniji zakrila približno polovico Sonca! (Obvezno z zaščitnimi očali.)</div></div><span class="badge badge-visible">Sončev</span></div>
        <div class="pass-row"><div><strong>12. januar 2028 · Delni Lunin mrk</strong><div style="font-size:0.75rem; color:var(--muted);">Naslednji izrazitejši delni mrk, nato pa 31. decembra 2028 še popolni "krvavi" Lunin mrk!</div></div><span class="badge badge-shadow">Lunin</span></div>
      </div>
    `;

    fetchWikiPhoto('File:FullMoon2010.jpg').then(photo => {
      const pBox = document.getElementById('moonPhotoBox');
      if (!pBox || state.activeTab !== 'moon') return;
      pBox.innerHTML = photo ? `<img src="${photo.url}" alt="Luna" /><span class="photo-caption">NASA / Wikimedia Commons</span>` : `<div style="text-align:center; font-size:3rem;">${moon.emoji}</div>`;
    });

    document.getElementById('nextMoonFactBtn').addEventListener('click', () => {
      state.moonFactIdx = (state.moonFactIdx + 1) % MOON_FACTS.length;
      const f = MOON_FACTS[state.moonFactIdx];
      document.getElementById('moonFactQ').textContent = f.q; document.getElementById('moonFactA').textContent = f.a;
    });

    document.getElementById('calFullMoonBtn').addEventListener('click', () => {
      downloadIcsEvent(`🌕 Polna luna${isDecSupermoon ? ' (Božična Superluna!)' : ''}`, nextFull, nextFullEnd,
        `Polna luna bo ob ${fullTimeShort}. Poglej v nebo, če bo jasno!`, 'polna-luna.ics');
    });
  }

  function getVoyager1LiveStats() {
    const now = new Date(), launch = new Date('1977-09-05T12:56:00Z');
    const refSunMs = Date.UTC(2026, 11, 7, 0, 0, 0);
    const distSunKm = 25817000000 + ((now.getTime() - refSunMs) / 1000) * 16.918;
    const jd = now.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
    const g = (((357.528 + 0.9856003 * n) % 360 + 360) % 360) * DEG2RAD;
    const earthHelioLon = ((280.460 + 0.9856474 * n + 1.915 * Math.sin(g)) * DEG2RAD) + Math.PI;
    const distEarthKm = distSunKm - AU_KM * Math.cos(35 * DEG2RAD) * Math.cos(earthHelioLon - 256 * DEG2RAD);
    const signalHours = distEarthKm / 299792.458 / 3600, missionDays = Math.floor((now - launch) / 86400000);
    return {
      distEarthKm, distEarthAu: distEarthKm / AU_KM, lightDays: distEarthKm / LIGHT_DAY_KM,
      distSunKm, distSunAu: distSunKm / AU_KM, speedKmh: 60905, signalHours,
      missionText: `${Math.floor(missionDays / 365.2425)} let, ${Math.floor(missionDays % 365.2425)} dni`
    };
  }

  async function fetchVoyagerLiveNews() {
    const cacheKey = 'nebesni_radar_sfnews_voyager1_v2';
    try { const raw = localStorage.getItem(cacheKey); if (raw) { const p = JSON.parse(raw); if (Date.now() - p.ts < 6 * 3600 * 1000) return p.data; } } catch (_) {}
    try {
      const res = await fetch('https://api.spaceflightnewsapi.net/v4/articles/?search=Voyager%201&limit=10');
      if (!res.ok) return null;
      const results = (await res.json())?.results || [];
      const art = results.find(a => !/^APOD:/i.test(a.title) && /voyager\s*1/i.test(`${a.title} ${a.summary || ''}`))
        || results.find(a => !/^APOD:/i.test(a.title) && /voyager/i.test(a.title || '')) || null;
      if (art) { try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: art })); } catch (_) {} }
      return art;
    } catch (_) { return null; }
  }

  function renderVoyagerTab() {
    const box = document.getElementById('sideContent');
    state.voyagerFactIdx = (state.voyagerFactIdx + 1) % VOYAGER_FACTS.length;
    const fact = VOYAGER_FACTS[state.voyagerFactIdx], v = getVoyager1LiveStats();
    const sigH = Math.floor(v.signalHours), sigM = Math.floor((v.signalHours - sigH) * 60), sigS = Math.floor(((v.signalHours - sigH) * 60 - sigM) * 60);

    box.innerHTML = `
      <div class="photo-box" id="voyagerPhotoBox"><span style="font-size:0.82rem; color:var(--muted);">Nalagam fotografijo plovila...</span></div>
      <div class="kid-box">
        <strong>🛸 Najbolj oddaljen človeški izdelek v vesolju!</strong>
        <div style="font-size:0.83rem; margin-top:3px;">🚀 Izstreljen: <b style="color:#fff;">5. 9. 1977</b></div>
        <div style="font-size:0.83rem; margin-top:2px;">🏁 <b style="color:#fff;">18. 11. 2026:</b> 1 svetlobni dan od Zemlje!</div>
        <div style="margin-top:8px; padding-top:8px; border-top:1px solid rgba(56,189,248,0.2);">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:4px;">
            <span class="badge badge-hot" id="voyLiveBadge">🟢 Live status: Aktiven</span>
            <span style="font-size:0.74rem; color:var(--muted);">Delujeta še 2/10 instrumentov (MAG, PWS)</span>
          </div>
          <div style="font-size:0.81rem; color:#cbd5e1;" id="voyStatusText">Pošilja podatke na Zemljo (signal potuje 24h+). Zaradi upadanja baterije (~4 W/leto) sta aktivna le še zadnja 2 instrumenta.</div>
          <div style="font-size:0.76rem; color:var(--muted); margin-top:5px;" id="voyNewsLine">📰 Preverjam zadnje novice o misiji...</div>
        </div>
      </div>
      <div class="did-you-know">
        <div class="dyk-top"><span class="dyk-label">💡 Ali ste vedeli?</span><button type="button" class="btn-xs" id="nextVoyFactBtn">🎲 Novo vprašanje</button></div>
        <div class="dyk-q" id="voyFactQ">${fact.q}</div><div class="dyk-a" id="voyFactA">${fact.a}</div>
      </div>
      <div class="voyager-map">
        <div style="font-size:0.74rem; color:var(--muted); margin-bottom:4px; text-transform:uppercase;">3D pogled: Osončje → Medzvezdni prostor → Zvezda Gliese 445</div>
        <svg viewBox="0 0 380 145" style="width:100%; height:auto; display:block;">
          <defs>
            <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fef08a"/><stop offset="45%" stop-color="#f59e0b"/><stop offset="100%" stop-color="rgba(245,158,11,0)"/></radialGradient>
            <radialGradient id="helioBubble" cx="35%" cy="60%" r="60%"><stop offset="0%" stop-color="rgba(56,189,248,0.03)"/><stop offset="85%" stop-color="rgba(244,114,182,0.12)"/><stop offset="100%" stop-color="rgba(244,114,182,0.32)"/></radialGradient>
          </defs>
          <ellipse cx="135" cy="92" rx="115" ry="40" fill="url(#helioBubble)" stroke="rgba(244,114,182,0.45)" stroke-dasharray="3 3" stroke-width="1"/>
          <text x="210" y="136" fill="#f472b6" font-size="8" text-anchor="middle">Heliopavza (121 AU)</text>
          <ellipse cx="105" cy="92" rx="20" ry="6.5" fill="none" stroke="rgba(56,189,248,0.45)" stroke-width="0.9"/>
          <ellipse cx="105" cy="92" rx="42" ry="14" fill="none" stroke="rgba(253,186,116,0.35)" stroke-width="0.9"/>
          <ellipse cx="105" cy="92" rx="68" ry="22" fill="none" stroke="rgba(253,230,138,0.35)" stroke-width="0.9"/>
          <ellipse cx="105" cy="92" rx="95" ry="31" fill="none" stroke="rgba(96,165,250,0.4)" stroke-width="0.9"/>
          <circle cx="105" cy="92" r="13" fill="url(#sunGlow)"/><circle cx="105" cy="92" r="4.5" fill="#fef08a"/>
          <text x="105" y="114" fill="#fbbf24" font-size="8" text-anchor="middle">Sonce</text>
          <circle cx="125" cy="92" r="2.5" fill="#38bdf8"/><text x="130" y="90" fill="#7dd3fc" font-size="7.5">Zemlja</text>
          <circle cx="64" cy="88" r="3.6" fill="#fdba74"/><circle cx="168" cy="85" r="3.2" fill="#fde68a"/><circle cx="22" cy="108" r="2.6" fill="#60a5fa"/>
          <text x="24" y="122" fill="#94a3b8" font-size="7.5">Neptun (30)</text>
          <line x1="105" y1="92" x2="275" y2="42" stroke="#34d399" stroke-width="1.6" stroke-dasharray="4 3"/>
          <line x1="275" y1="42" x2="352" y2="20" stroke="rgba(251,191,36,0.4)" stroke-width="1.2" stroke-dasharray="2 3"/>
          <circle cx="275" cy="42" r="9" fill="rgba(52,211,153,0.2)">
            <animate attributeName="r" values="6;13;6" dur="2.5s" repeatCount="indefinite"/>
            <animate attributeName="opacity" values="0.6;0.1;0.6" dur="2.5s" repeatCount="indefinite"/>
          </circle>
          <circle cx="275" cy="42" r="4" fill="#34d399"/>
          <text x="268" y="28" fill="#34d399" font-size="8.5" font-weight="bold" text-anchor="middle">Voyager 1 (~${Math.round(v.distSunAu)} AU)</text>
          <circle cx="354" cy="20" r="4.5" fill="#f87171"/><circle cx="354" cy="20" r="9" fill="rgba(248,113,113,0.25)"/>
          <text x="346" y="38" fill="#fca5a5" font-size="8" font-weight="bold" text-anchor="middle">Gliese 445</text>
        </svg>
      </div>
      <div class="metrics">
        <div class="metric" style="grid-column: span 2;">
          <div class="metric-label">Oddaljenost od Zemlje (v živo)</div>
          <div class="voyager-counter" id="voyEarthKm">${Math.round(v.distEarthKm).toLocaleString('sl-SI')} km</div>
          <div class="metric-hint" id="voyEarthSub">${v.distEarthAu.toFixed(4)} AU · ${v.lightDays.toFixed(5)} svetlobnega dneva</div>
        </div>
        <div class="metric"><div class="metric-label">Oddaljenost od Sonca</div><div class="metric-val" id="voySunKm">${(v.distSunKm / 1e9).toFixed(4)} mrd km</div><div class="metric-hint" id="voySunAu">${v.distSunAu.toFixed(3)} AU</div></div>
        <div class="metric"><div class="metric-label">Hitrost (glede na Sonce)</div><div class="metric-val">${v.speedKmh.toLocaleString('sl-SI')} km/h</div><div class="metric-hint">16,92 km vsako sekundo!</div></div>
        <div class="metric"><div class="metric-label">Čas signala (1 smer)</div><div class="metric-val" id="voySignal">${sigH}h ${String(sigM).padStart(2,'0')}m ${String(sigS).padStart(2,'0')}s</div><div class="metric-hint">Svetlobna hitrost</div></div>
        <div class="metric"><div class="metric-label">Čas potovanja</div><div class="metric-val">${v.missionText}</div><div class="metric-hint">Od 5. septembra 1977</div></div>
        <div class="metric" style="grid-column: span 2; border-color: rgba(248,113,113,0.35);">
          <div class="metric-label">⭐ Prva zvezda na poti: Gliese 445 (ozvezdje Žirafe)</div>
          <div class="metric-val" style="color:#fca5a5;">Čez pribl. 40.000 let · mimolet na 1,65 sv. leta</div>
          <div class="metric-hint">Trenutna razdalja do zvezde je ~17,1 svetlobnega leta (~162 bilijonov km), a tudi zvezda leti proti nam!</div>
        </div>
      </div>
    `;

    document.getElementById('nextVoyFactBtn').addEventListener('click', () => {
      state.voyagerFactIdx = (state.voyagerFactIdx + 1) % VOYAGER_FACTS.length;
      const f = VOYAGER_FACTS[state.voyagerFactIdx];
      document.getElementById('voyFactQ').textContent = f.q; document.getElementById('voyFactA').textContent = f.a;
    });

    fetchWikiPhoto('Voyager 1').then(photo => {
      const pBox = document.getElementById('voyagerPhotoBox');
      if (!pBox || state.activeTab !== 'voyager') return;
      pBox.innerHTML = photo ? `<img src="${photo.url}" alt="Voyager 1" /><span class="photo-caption">Wikipedia: ${photo.title}</span>` : `<div style="text-align:center; color:var(--muted); font-size:0.85rem;">🛸 NASA / JPL Voyager 1</div>`;
    });

    fetchVoyagerLiveNews().then(art => {
      const line = document.getElementById('voyNewsLine'), badge = document.getElementById('voyLiveBadge');
      if (!line || state.activeTab !== 'voyager') return;
      if (!art) { line.textContent = '📰 Trenutno ni novih izrednih poročil o Voyagerju 1.'; return; }
      const pubDate = new Date(art.published_at), ageDays = (Date.now() - pubDate.getTime()) / 86400000;
      if (badge && ageDays <= 14 && /glitch|offline|lost|shut\s?down|fail|silent|malfunction|anomaly/i.test(art.title || '')) {
        badge.className = 'badge badge-visible'; badge.textContent = '⚠️ Novo poročilo!';
      }
      const shortSum = art.summary ? `<div style="font-size:0.74rem; color:#94a3b8; margin-top:2px;">${art.summary.slice(0, 145).trim()}…</div>` : '';
      line.innerHTML = `📰 <b style="color:#e2e8f0;">${pubDate.toLocaleDateString('sl-SI')} (${art.news_site || 'Novica'}):</b> <a href="${art.url}" target="_blank" rel="noopener" style="color:var(--accent); text-decoration:none;">${art.title} ↗</a>${shortSum}`;
    });
  }

  const SPACE_TELESCOPES = [
    {
      id: 'jwst',
      label: 'JWST',
      fullName: 'James Webb Space Telescope',
      agency: 'NASA / ESA / CSA',
      launchDate: '2021-12-25',
      location: 'Lagrangeeva točka L2 (~1,5 mio km od Zemlje)',
      purpose: 'Infrardeče opazovanje prvih galaksij, meglic in atmosfer eksoplanetov.',
      query: 'James Webb nebula'
    },
    {
      id: 'hubble',
      label: 'Hubble',
      fullName: 'Hubble Space Telescope',
      agency: 'NASA / ESA',
      launchDate: '1990-04-24',
      location: 'Nizka Zemljina orbita (~535 km)',
      purpose: 'Opazovanje vesolja v vidni, UV in bližnji infrardeči svetlobi.',
      query: 'Hubble nebula'
    },
    {
      id: 'chandra',
      label: 'Chandra',
      fullName: 'Chandra X-ray Observatory',
      agency: 'NASA',
      launchDate: '1999-07-23',
      location: 'Visoko eliptična orbita (do ~139.000 km)',
      purpose: 'Rentgensko opazovanje črnih lukenj, supernov in vročega plina.',
      query: 'Chandra X-ray'
    },
    {
      id: 'fermi',
      label: 'Fermi',
      fullName: 'Fermi Gamma-ray Space Telescope',
      agency: 'NASA',
      launchDate: '2008-06-11',
      location: 'Nizka Zemljina orbita (~550 km)',
      purpose: 'Spremljanje najmočnejših izbruhov žarkov gama, pulzarjev in kvazarjev.',
      query: 'Fermi gamma'
    }
  ];

  function formatTimeInSpace(isoDate) {
    const launch = new Date(isoDate);
    const diffDays = Math.max(0, Math.floor((Date.now() - launch.getTime()) / 86400000));
    const years = Math.floor(diffDays / 365.2425);
    const days = Math.floor(diffDays % 365.2425);
    return `${years} let, ${days} dni`;
  }

  async function fetchNasaLibraryImages(query, cacheKey, maxAgeMs = 12 * 3600000) {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.items) && parsed.items.length && Date.now() - parsed.ts < maxAgeMs) {
          return parsed.items;
        }
      }
    } catch (_) {}

    const url = `https://images-api.nasa.gov/search?q=${encodeURIComponent(query)}&media_type=image&page_size=20`;
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const rawItems = data?.collection?.items || [];
    const items = rawItems
      .map((item) => {
        const meta = item?.data?.[0];
        const link = item?.links?.find((l) => l.render === 'image' && l.href);
        if (!meta || !link) return null;
        const cleanDesc = String(meta.description || meta.description_508 || '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 320);
        return {
          title: String(meta.title || 'Vesoljska fotografija'),
          date: String(meta.date_created || '').slice(0, 10),
          description: cleanDesc,
          center: String(meta.center || 'NASA'),
          url: String(link.href)
        };
      })
      .filter(Boolean);

    if (items.length) {
      try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items })); } catch (_) {}
    }
    return items;
  }

  async function renderTelescopesTab() {
    const box = document.getElementById('sideContent');
    const tel = SPACE_TELESCOPES.find((t) => t.id === state.telescopeId) || SPACE_TELESCOPES[0];
    state.telescopeId = tel.id;

    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">🌌 Nalagam posnetke teleskopa ${tel.label}...</div>`;

    try {
      let items = state.telescopeCache.get(tel.id);
      if (!items) {
        items = await fetchNasaLibraryImages(tel.query, `nebesni_radar_telescopes_v2_${tel.id}`, 24 * 3600000);
        state.telescopeCache.set(tel.id, items);
      }
      if (state.activeTab !== 'telescopes') return;
      if (!items.length) throw new Error('Ni najdenih slik.');

      const daySeed = Math.floor(Date.now() / 86400000);
      const item = items[(daySeed + state.telescopeOffset) % items.length];
      const imgDate = item.date ? new Date(item.date).toLocaleDateString('sl-SI') : '—';

      box.replaceChildren();

      const pills = document.createElement('div');
      pills.className = 'telescope-pills';
      SPACE_TELESCOPES.forEach((t) => {
        const b = document.createElement('button');
        b.className = `btn-sm${t.id === tel.id ? ' active' : ''}`;
        b.textContent = t.label;
        b.addEventListener('click', () => {
          state.telescopeId = t.id;
          state.telescopeOffset = 0;
          renderTelescopesTab();
        });
        pills.appendChild(b);
      });
      const nextBtn = document.createElement('button');
      nextBtn.className = 'btn-sm spacer';
      nextBtn.textContent = '↻ Druga slika';
      nextBtn.addEventListener('click', () => {
        state.telescopeOffset += 1;
        renderTelescopesTab();
      });
      pills.appendChild(nextBtn);
      box.appendChild(pills);

      const photoBox = document.createElement('div');
      photoBox.className = 'photo-box telescope-photo';
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = item.title;
      const cap = document.createElement('span');
      cap.className = 'photo-caption';
      cap.textContent = `${tel.label} · ${item.center} · ${imgDate}`;
      photoBox.append(img, cap);
      box.appendChild(photoBox);

      const infoCard = document.createElement('div');
      infoCard.className = 'info-block';
      const h = document.createElement('strong');
      h.style.color = '#fff';
      h.style.display = 'block';
      h.textContent = item.title;
      const metaLine = document.createElement('div');
      metaLine.className = 'event-meta';
      metaLine.textContent = `📸 ${tel.fullName} · ${imgDate}`;
      const desc = document.createElement('p');
      desc.className = 'telescope-desc';
      desc.textContent = item.description ? `${item.description}${item.description.length >= 320 ? '…' : ''}` : 'Posnetek vesoljskega teleskopa iz arhiva NASA Image Library.';
      infoCard.append(h, metaLine, desc);
      box.appendChild(infoCard);

      const metrics = document.createElement('div');
      metrics.className = 'metrics';
      const m1 = document.createElement('div');
      m1.className = 'metric';
      m1.innerHTML = `<div class="metric-label">V vesolju</div><div class="metric-val">${formatTimeInSpace(tel.launchDate)}</div><div class="metric-hint">Izstreljen: ${new Date(tel.launchDate).toLocaleDateString('sl-SI')}</div>`;
      const m2 = document.createElement('div');
      m2.className = 'metric';
      m2.innerHTML = `<div class="metric-label">Agencija</div><div class="metric-val" style="font-size:0.88rem;">${tel.agency}</div><div class="metric-hint">Aktivna misija</div>`;
      metrics.append(m1, m2);
      box.appendChild(metrics);

      const specs = document.createElement('div');
      specs.className = 'kid-box';
      specs.innerHTML = `<strong>${tel.fullName}</strong><div><strong>📍 Lokacija:</strong> ${tel.location}</div><div style="margin-top:4px;"><strong>🎯 Namen:</strong> ${tel.purpose}</div>`;
      box.appendChild(specs);
    } catch (_) {
      box.innerHTML = `<div class="info-block" style="color:var(--danger);">Slike vesoljskih teleskopov trenutno niso dosegljive. Poskusi pozneje.</div>`;
    }
  }

  function renderNewsTab() {
    const box = document.getElementById('sideContent');
    const now = new Date(), moon = getMoonPhaseInfo(now);
    const moonAdvice = moon.illum <= 35 ? 'Odlično! Luna je majhna, zato je nebo lepo temno.' : (moon.illum >= 75 ? 'Svetla Luna nekoliko osvetljuje nebo.' : 'Zmerna mesečina.');
    const upcoming = ASTRONOMICAL_EVENTS.map(ev => ({ ...ev, startDt: new Date(ev.start), endDt: new Date(ev.end) }))
      .filter(ev => ev.endDt.getTime() > now.getTime()).sort((a, b) => a.startDt - b.startDt);

    box.innerHTML = `
      <div class="info-block" style="display:flex; align-items:center; gap:12px;">
        <div style="font-size:2.2rem;">${moon.emoji}</div>
        <div><div style="font-weight:700; font-size:0.95rem;">Luna nocoj: ${moon.name} (${moon.illum}%)</div><div style="font-size:0.79rem; color:var(--muted);">${moonAdvice}</div></div>
      </div>
      <div class="quick-list-title" style="margin-top:6px;">Prihajajoči nebesni dogodki (2026–2027)</div>
      ${upcoming.map((ev, idx) => {
        const diffDays = Math.ceil((ev.startDt - now) / 86400000);
        let badge = `<span class="badge badge-sunlit">Čez ${diffDays} dni</span>`;
        if (ev.startDt.getTime() <= now.getTime()) badge = `<span class="badge badge-hot">✨ AKTIVNO ZDAJ!</span>`;
        else if (diffDays <= 10) badge = `<span class="badge badge-visible">🔥 Čez ${diffDays} dni!</span>`;
        const isHi = state.highlightedEventId === ev.id ? ' highlight-event' : '';
        return `<div id="ev-${ev.id}" class="event-card${isHi}"><div class="event-top"><div class="event-title">${ev.title}</div>${badge}</div><div class="event-meta">📅 ${ev.dateLabel} · 🧭 ${ev.where}</div><div class="event-desc">${ev.desc}</div><button class="btn-sm" data-evidx="${idx}">📅 Dodaj v koledar</button></div>`;
      }).join('')}
    `;
    box.querySelectorAll('[data-evidx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const ev = upcoming[Number(btn.dataset.evidx)];
        downloadIcsEvent(ev.title, ev.startDt, ev.endDt, `${ev.where}\n\n${ev.desc}`, `${ev.id}.ics`);
      });
    });
  }

  function selectSatellite(id, shouldScroll = false) {
    state.selectedId = id;
    switchTab('object', shouldScroll, true);
    const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
    updateSelectedTrail(getSimNow(), observerGd);
    renderSidePanel();
  }

  // === 14. ZOOM, PAN, FULLSCREEN, KOMPAS, SLOJI ===
  function updateZoomUi() {
    document.getElementById('zoomResetBtn').textContent = `${state.zoom.toFixed(1).replace('.0', '')}×`;
    canvas.style.cursor = state.zoom > 1 ? 'grab' : 'crosshair';
  }

  function setZoom(newZoom) {
    state.zoom = Math.max(1, Math.min(3.5, newZoom));
    if (state.zoom === 1) { state.panX = 0; state.panY = 0; }
    updateZoomUi();
  }

  document.getElementById('zoomInBtn').addEventListener('click', () => setZoom(state.zoom + 0.6));
  document.getElementById('zoomOutBtn').addEventListener('click', () => setZoom(state.zoom - 0.6));
  document.getElementById('zoomResetBtn').addEventListener('click', () => setZoom(1));

  // Vlečenje po radarju (pan), kadar je povečan
  let dragStart = null, didDrag = false;
  canvas.addEventListener('pointerdown', e => {
    if (state.zoom <= 1) return;
    dragStart = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY };
    didDrag = false;
  });
  window.addEventListener('pointermove', e => {
    if (!dragStart) return;
    const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
    if (Math.hypot(dx, dy) > 5) didDrag = true;
    const maxPan = 180 * (state.zoom - 1);
    state.panX = Math.max(-maxPan, Math.min(maxPan, dragStart.px + dx));
    state.panY = Math.max(-maxPan, Math.min(maxPan, dragStart.py + dy));
  });
  window.addEventListener('pointerup', () => { dragStart = null; });

  function updateRadarTip() {
    const el = document.getElementById('radarTipLine');
    if (!el) return;
    if (state.compassOn) {
      el.textContent = '📱 Drži telefon pred sabo rahlo nagnjen proti nebu (~45°). Zelena puščica ▲ kaže naravnost pred tebe.';
    } else if (state.skyMirror) {
      el.textContent = '📱 Pogled NEBO: telefon dvigni proti nebu ali glej proti Jugu (Vzhod je levo, Zahod desno).';
    } else {
      el.textContent = '📱 Pogled KARTA: kot zemljevid na mizi (Sever zgoraj, Vzhod desno, Zahod levo).';
    }
  }

  function syncLayerButtons() {
    document.getElementById('layerStations').classList.toggle('active', state.layers.stations);
    document.getElementById('layerSats').classList.toggle('active', state.layers.sat);
    document.getElementById('layerStarlink').classList.toggle('active', state.layers.starlink);
    document.getElementById('layerDebris').classList.toggle('active', state.layers.debris);
    document.getElementById('starsBtn').classList.toggle('active', state.showStars);
  }

  function toggleFullscreen() {
    const card = document.getElementById('radarCard'), btn = document.getElementById('fullscreenBtn');
    const isFs = Boolean(document.fullscreenElement) || card.classList.contains('is-fullscreen');
    if (isFs) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      card.classList.remove('is-fullscreen'); btn.textContent = '⛶';
    } else {
      card.classList.add('is-fullscreen'); btn.textContent = '✕';
      if (card.requestFullscreen) card.requestFullscreen().catch(() => {});
    }
  }

  document.addEventListener('fullscreenchange', () => {
    const card = document.getElementById('radarCard'), btn = document.getElementById('fullscreenBtn');
    if (!document.fullscreenElement && card.classList.contains('is-fullscreen')) {
      card.classList.remove('is-fullscreen'); btn.textContent = '⛶';
    }
  });

  function handleOrientationEvent(e, isAbsolute) {
    if (!state.compassOn) return;
    if (isAbsolute) state.hasAbsoluteOrientation = true;
    else if (state.hasAbsoluteOrientation) return;
    const heading = typeof e.webkitCompassHeading === 'number' ? e.webkitCompassHeading : (typeof e.alpha === 'number' ? (360 - e.alpha) % 360 : null);
    if (heading == null || Number.isNaN(heading)) return;
    const diff = ((heading - state.compassHeading + 540) % 360) - 180;
    state.compassHeading = (state.compassHeading + diff * 0.28 + 360) % 360;
    document.getElementById('compassHud').textContent = `🧭 ${azimuthToCompass(state.compassHeading)} (${Math.round(state.compassHeading)}°)`;
  }

  async function toggleCompass() {
    const btn = document.getElementById('compassBtn'), hud = document.getElementById('compassHud'), mirrorBtn = document.getElementById('mirrorBtn');
    if (state.compassOn) {
      state.compassOn = false; btn.classList.remove('active-green'); hud.classList.remove('show'); mirrorBtn.style.display = 'block';
      updateRadarTip(); return;
    }
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        if (await DeviceOrientationEvent.requestPermission() !== 'granted') { alert('Dovoljenje za kompas ni bilo odobreno.'); return; }
      } catch (_) { alert('Za kompas je potrebna HTTPS povezava.'); return; }
    }
    if (!window.DeviceOrientationEvent) { alert('Naprava ne podpira kompasa.'); return; }
    state.compassOn = true; btn.classList.add('active-green'); hud.classList.add('show'); mirrorBtn.style.display = 'none';
    updateRadarTip();
    window.addEventListener('deviceorientationabsolute', e => handleOrientationEvent(e, true));
    window.addEventListener('deviceorientation', e => handleOrientationEvent(e, false));
  }

  function restartComputeLoop() {
    if (state.computeTimer) clearInterval(state.computeTimer);
    state.computeTimer = setInterval(() => {
      recomputePositions();
      if (state.lastRefreshTs && !state.isRefreshing && Date.now() - state.lastRefreshTs >= CACHE_MAX_AGE_MS && state.simSpeed === 1) {
        loadAllLayers(true);
      }
      if (state.activeTab === 'voyager' && state.panelOpen) {
        const v = getVoyager1LiveStats();
        const ek = document.getElementById('voyEarthKm'), es = document.getElementById('voyEarthSub');
        const sk = document.getElementById('voySunKm'), sa = document.getElementById('voySunAu');
        const sg = document.getElementById('voySignal');
        if (ek) ek.textContent = `${Math.round(v.distEarthKm).toLocaleString('sl-SI')} km`;
        if (es) es.textContent = `${v.distEarthAu.toFixed(4)} AU · ${v.lightDays.toFixed(5)} svetlobnega dneva`;
        if (sk) sk.textContent = `${(v.distSunKm / 1e9).toFixed(4)} mrd km`;
        if (sa) sa.textContent = `${v.distSunAu.toFixed(3)} AU`;
        if (sg) {
          const h = Math.floor(v.signalHours), m = Math.floor((v.signalHours - h) * 60), s = Math.floor(((v.signalHours - h) * 60 - m) * 60);
          sg.textContent = `${h}h ${String(m).padStart(2,'0')}m ${String(s).padStart(2,'0')}s`;
        }
      }
    }, state.simSpeed > 1 ? 200 : 1000);
  }

  function findNearestSat(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    let best = null, bestDist = 24;
    for (const sat of state.livePositions) {
      if (sat._px == null) continue;
      const d = Math.hypot(sat._px - x, sat._py - y);
      if (d < bestDist) { bestDist = d; best = sat; }
    }
    return best;
  }

  canvas.addEventListener('mousemove', e => {
    const hit = findNearestSat(e.clientX, e.clientY);
    state.hoveredId = hit ? hit.id : null;
    if (state.zoom <= 1) canvas.style.cursor = hit ? 'pointer' : 'crosshair';
  });
  canvas.addEventListener('click', e => {
    if (didDrag) { didDrag = false; return; }
    const hit = findNearestSat(e.clientX, e.clientY);
    if (hit) selectSatellite(hit.id, true);
  });

  document.getElementById('panelToggleBtn').addEventListener('click', () => {
    state.panelOpen = !state.panelOpen; syncPanelCollapse();
  });

  document.getElementById('tabObject').addEventListener('click', () => switchTab('object', true));
  document.getElementById('tabIss').addEventListener('click', () => switchTab('iss', true));
  document.getElementById('tabStarlink').addEventListener('click', () => switchTab('starlink', true));
  document.getElementById('tabVoyager').addEventListener('click', () => switchTab('voyager', true));
  document.getElementById('tabLaunches').addEventListener('click', () => switchTab('launches', true));
  document.getElementById('tabAlerts').addEventListener('click', () => switchTab('alerts', true));
  document.getElementById('tabSolar').addEventListener('click', () => switchTab('solar', true));
  document.getElementById('tabMoon').addEventListener('click', () => switchTab('moon', true));
  document.getElementById('tabTelescopes').addEventListener('click', () => switchTab('telescopes', true));
  document.getElementById('tabNews').addEventListener('click', () => { state.highlightedEventId = null; switchTab('news', true); });

  document.getElementById('modeVisible').addEventListener('click', () => {
    state.filterMode = 'visible';
    document.getElementById('modeVisible').classList.add('active');
    document.getElementById('modeAll').classList.remove('active');
    recomputePositions(); if (!state.selectedId && state.activeTab === 'object') renderSidePanel();
  });
  document.getElementById('modeAll').addEventListener('click', () => {
    state.filterMode = 'all';
    document.getElementById('modeAll').classList.add('active');
    document.getElementById('modeVisible').classList.remove('active');
    recomputePositions(); if (!state.selectedId && state.activeTab === 'object') renderSidePanel();
  });

  [
    ['layerStations', 'stations'], ['layerSats', 'sat'],
    ['layerStarlink', 'starlink'], ['layerDebris', 'debris']
  ].forEach(([btnId, key]) => {
    document.getElementById(btnId).addEventListener('click', () => {
      state.layers[key] = !state.layers[key];
      syncLayerButtons();
      recomputePositions();
      if (!state.selectedId && state.activeTab === 'object') renderSidePanel();
    });
  });

  document.getElementById('starsBtn').addEventListener('click', () => {
    state.showStars = !state.showStars; syncLayerButtons();
  });

  document.getElementById('compassBtn').addEventListener('click', toggleCompass);
  document.getElementById('fullscreenBtn').addEventListener('click', toggleFullscreen);

  document.getElementById('issPingBtn').addEventListener('click', () => {
    state.issPingOn = !state.issPingOn;
    const btn = document.getElementById('issPingBtn');
    btn.classList.toggle('active-pink', state.issPingOn);
    btn.textContent = state.issPingOn ? '🔔 ISS Ping: ON' : '🔔 ISS Ping';
    if (state.issPingOn) { playRadarPing(false); state.issAboveNotified = false; recomputePositions(); }
  });

  document.getElementById('speedBtn').addEventListener('click', () => {
    const btn = document.getElementById('speedBtn');
    if (state.simSpeed === 1) {
      state.simSpeed = 20; state.simStartRealMs = Date.now(); state.simStartSimMs = Date.now();
      btn.classList.add('active-gold'); btn.textContent = '⏸️ V živo';
    } else {
      state.simSpeed = 1; btn.classList.remove('active-gold'); btn.textContent = '⏩ 20×';
    }
    recomputePositions(); restartComputeLoop();
  });

  document.getElementById('mirrorBtn').addEventListener('click', () => {
    state.skyMirror = !state.skyMirror;
    document.getElementById('mirrorBtn').textContent = state.skyMirror ? '🔄 Nebo' : '🔄 Karta';
    updateRadarTip();
  });

  document.getElementById('issLiveCamBtn').addEventListener('click', () => {
    window.open('https://www.youtube.com/@NASA/streams', '_blank', 'noopener');
  });

  document.getElementById('refreshDataBtn').addEventListener('click', () => loadAllLayers(true));

  let geoLookupSeq = 0;

  async function resolvePlaceName(lat, lon) {
    const cacheKey = `nebesni_radar_geo_name_${lat.toFixed(2)}_${lon.toFixed(2)}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) return cached;
    } catch (_) {}

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(5))}&lon=${encodeURIComponent(lon.toFixed(5))}&zoom=13&accept-language=sl`;
      const resp = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!resp.ok) return null;
      const data = await resp.json();
      const addr = data?.address || {};
      const rawName = addr.city || addr.town || addr.village || addr.municipality || addr.hamlet || addr.suburb || addr.locality || addr.county || data?.name || '';
      const cleanName = String(rawName).replace(/^Občina\s+/i, '').trim();
      if (cleanName) {
        try { localStorage.setItem(cacheKey, cleanName); } catch (_) {}
        return cleanName;
      }
    } catch (_) {}
    return null;
  }

  const LAST_LOC_KEY = 'nebesni_radar_last_loc';

  function applyLocationDisplay() {
    const locBadge = document.getElementById('locBadge');
    if (!locBadge) return;
    const coordText = `${state.lat.toFixed(2)}°, ${state.lon.toFixed(2)}°`;
    locBadge.textContent = `📍 ${state.placeName || 'Lokacija'} (${coordText})`;
  }

  function saveLastLocation() {
    try {
      localStorage.setItem(LAST_LOC_KEY, JSON.stringify({
        lat: state.lat,
        lon: state.lon,
        altKm: state.altKm,
        placeName: state.placeName
      }));
    } catch (_) {}
  }

  function loadSavedLocation() {
    try {
      const raw = localStorage.getItem(LAST_LOC_KEY);
      if (!raw) return false;
      const p = JSON.parse(raw);
      if (typeof p.lat === 'number' && typeof p.lon === 'number') {
        state.lat = p.lat;
        state.lon = p.lon;
        state.altKm = typeof p.altKm === 'number' ? p.altKm : 0.3;
        state.placeName = typeof p.placeName === 'string' && p.placeName ? p.placeName : 'Lokacija';
        applyLocationDisplay();
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function fallbackIpLocation() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const resp = await fetch('https://ipwho.is/', { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data || data.success === false) return null;
      const lat = Number(data.latitude);
      const lon = Number(data.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        lat,
        lon,
        placeName: String(data.city || data.region || 'Lokacija').trim()
      };
    } catch (_) {
      return null;
    }
  }

  function applyResolvedCoords(lat, lon, altKm, approx = false, knownName = null) {
    state.lat = lat;
    state.lon = lon;
    state.altKm = altKm;
    state.placeName = knownName || 'Lokacija';
    state.passesCache.clear();
    state.issNextPass = null;
    state.starlinkSummary = null;
    applyLocationDisplay();
    const locBadge = document.getElementById('locBadge');
    if (locBadge) {
      locBadge.title = approx
        ? 'Približna lokacija po IP-naslovu (dovoli GPS v brskalniku za točen kraj)'
        : 'Točna GPS lokacija naprave';
    }
    if (!approx) saveLastLocation();
    updateIssTopStrip();
    recomputePositions();
    renderSidePanel();
  }

  function detectLocation(silent = false) {
    const gpsBtn = document.getElementById('gpsBtn');
    const locBadge = document.getElementById('locBadge');
    const hasSaved = (() => {
      try { return Boolean(localStorage.getItem(LAST_LOC_KEY)); } catch (_) { return false; }
    })();

    const tryFallbackOrKeep = async (err) => {
      const shouldTryIp = !hasSaved || !silent;
      if (shouldTryIp) {
        const ipLoc = await fallbackIpLocation();
        if (ipLoc) {
          applyResolvedCoords(ipLoc.lat, ipLoc.lon, 0.3, true, ipLoc.placeName);
          const seq = ++geoLookupSeq;
          const slName = await resolvePlaceName(ipLoc.lat, ipLoc.lon);
          if (seq === geoLookupSeq && slName) {
            state.placeName = slName;
            applyLocationDisplay();
          }
          if (gpsBtn) gpsBtn.classList.remove('is-spinning');
          return;
        }
      }

      if (gpsBtn) gpsBtn.classList.remove('is-spinning');
      applyLocationDisplay();
      if (locBadge && err?.code === 1) {
        locBadge.title = 'Dostop do GPS je blokiran v brskalniku (uporabljena je zadnja/privzeta lokacija).';
      }
    };

    if (!navigator.geolocation) {
      tryFallbackOrKeep(null);
      return;
    }

    if (gpsBtn) gpsBtn.classList.add('is-spinning');
    if (!silent && locBadge) locBadge.textContent = '📍 Osvežujem...';

    navigator.geolocation.getCurrentPosition(
      async pos => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const altKm = (pos.coords.altitude || 300) / 1000;
        applyResolvedCoords(lat, lon, altKm, false, 'Lokacija');

        const seq = ++geoLookupSeq;
        const name = await resolvePlaceName(lat, lon);
        if (gpsBtn) gpsBtn.classList.remove('is-spinning');
        if (seq !== geoLookupSeq || !name) return;
        state.placeName = name;
        applyLocationDisplay();
        saveLastLocation();
      },
      (err) => {
        tryFallbackOrKeep(err);
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
    );
  }

  document.getElementById('gpsBtn').addEventListener('click', () => detectLocation(false));

  function initPotdModal() {
    const btn = document.getElementById('potdBtn');
    const modal = document.getElementById('potdModal');
    const modalClose = document.getElementById('potdModalClose');
    const nextBtn = document.getElementById('potdNextBtn');
    const titleEl = document.getElementById('potdModalTitle');
    const metaEl = document.getElementById('potdMeta');
    const imgWrap = document.getElementById('potdImgWrap');
    const descEl = document.getElementById('potdDesc');
    if (!btn || !modal) return;

    const POTD_KEY = 'nebesni_radar_potd_v2';
    const POTD_LIST_KEY = 'nebesni_radar_potd_pool_v2';
    let pool = [];
    let poolIdx = 0;

    const renderEntry = (entry) => {
      titleEl.textContent = `🌌 ${entry.title || 'Slika dneva'}`;
      metaEl.textContent = `${entry.source || 'NASA'}${entry.date ? ` · ${entry.date}` : ''}`;
      imgWrap.replaceChildren();
      const img = document.createElement('img');
      img.src = entry.url;
      img.alt = entry.title || 'Slika dneva';
      img.addEventListener('error', () => {
        imgWrap.innerHTML = '<span class="potd-loading" style="color:var(--danger);">Slike ni bilo mogoče prikazati. Klikni »Druga slika«.</span>';
      });
      imgWrap.appendChild(img);
      descEl.textContent = entry.description || 'Dnevna astronomska fotografija vesolja.';
    };

    const loadPool = async () => {
      if (pool.length) return pool;
      pool = await fetchNasaLibraryImages('nebula', POTD_LIST_KEY, 24 * 3600000);
      if (!pool.length) {
        pool = await fetchNasaLibraryImages('galaxy', `${POTD_LIST_KEY}_alt`, 24 * 3600000);
      }
      poolIdx = Math.floor(Date.now() / 86400000) % Math.max(1, pool.length);
      return pool;
    };

    const loadDaily = async () => {
      const todayKey = new Date().toISOString().slice(0, 10);
      try {
        const raw = localStorage.getItem(POTD_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.day === todayKey && parsed.entry?.url) {
            renderEntry(parsed.entry);
            return;
          }
        }
      } catch (_) {}

      imgWrap.innerHTML = '<span class="potd-loading">Nalagam vesoljsko sliko dneva...</span>';
      descEl.textContent = '';

      let entry = null;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4500);
        const resp = await fetch('https://api.nasa.gov/planetary/apod?api_key=DEMO_KEY&thumbs=true', { signal: ctrl.signal });
        clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          const url = data.media_type === 'video' ? data.thumbnail_url : data.url;
          if (url) {
            entry = {
              title: data.title || 'NASA Slika dneva',
              date: data.date ? new Date(data.date).toLocaleDateString('sl-SI') : '',
              source: 'NASA APOD',
              description: String(data.explanation || '').slice(0, 420),
              url
            };
          }
        }
      } catch (_) {}

      if (!entry) {
        try {
          const list = await loadPool();
          if (list.length) {
            const pick = list[Math.floor(Date.now() / 86400000) % list.length];
            entry = {
              title: pick.title,
              date: pick.date ? new Date(pick.date).toLocaleDateString('sl-SI') : '',
              source: `NASA · ${pick.center}`,
              description: pick.description,
              url: pick.url
            };
          }
        } catch (_) {}
      }

      if (entry) {
        try { localStorage.setItem(POTD_KEY, JSON.stringify({ day: todayKey, entry })); } catch (_) {}
        renderEntry(entry);
      } else {
        imgWrap.innerHTML = '<span class="potd-loading" style="color:var(--danger);">Slika dneva trenutno ni dosegljiva.</span>';
      }
    };

    btn.addEventListener('click', () => {
      modal.hidden = false;
      loadDaily();
    });

    if (nextBtn) {
      nextBtn.addEventListener('click', async () => {
        imgWrap.innerHTML = '<span class="potd-loading">Iščem drugo sliko...</span>';
        try {
          const list = await loadPool();
          if (!list.length) throw new Error('Empty');
          poolIdx = (poolIdx + 1) % list.length;
          const pick = list[poolIdx];
          renderEntry({
            title: pick.title,
            date: pick.date ? new Date(pick.date).toLocaleDateString('sl-SI') : '',
            source: `NASA · ${pick.center}`,
            description: pick.description,
            url: pick.url
          });
        } catch (_) {
          imgWrap.innerHTML = '<span class="potd-loading" style="color:var(--danger);">Slike trenutno ni mogoče naložiti.</span>';
        }
      });
    }

    const closeModal = () => { modal.hidden = true; };
    if (modalClose) modalClose.addEventListener('click', closeModal);
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeModal();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && !modal.hidden) closeModal();
    });
  }

  function initPwaInstall() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {});
    }

    const heroHeader = document.getElementById('heroHeader');
    const btn = document.getElementById('installAppBtn');
    const modal = document.getElementById('installModal');
    const modalBody = document.getElementById('installModalBody');
    const modalClose = document.getElementById('installModalClose');
    if (!btn || !heroHeader) return;

    const INSTALLED_KEY = 'nebesni_radar_app_installed';

    const getInstalledFlag = () => {
      try { return localStorage.getItem(INSTALLED_KEY) === '1'; } catch (_) { return false; }
    };
    const setInstalledFlag = (val) => {
      try {
        if (val) localStorage.setItem(INSTALLED_KEY, '1');
        else localStorage.removeItem(INSTALLED_KEY);
      } catch (_) {}
    };

    let deferredPrompt = null;
    const standaloneMq = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
    const isStandalone = () =>
      Boolean(standaloneMq && standaloneMq.matches) ||
      window.navigator.standalone === true ||
      document.referrer.startsWith('android-app://');
    const isIOS = () =>
      /iphone|ipad|ipod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    const setInstallVisible = (visible) => {
      btn.hidden = !visible;
      heroHeader.classList.toggle('has-install', visible);
    };

    const closeModal = () => {
      if (modal) modal.hidden = true;
    };

    const openModal = (text) => {
      if (!modal || !modalBody) return;
      modalBody.textContent = text;
      modal.hidden = false;
    };

    const shouldShowInstall = () => {
      if (isIOS() && isStandalone()) return false;
      if (getInstalledFlag()) return Boolean(deferredPrompt);
      return true;
    };

    setInstallVisible(shouldShowInstall());

    if (standaloneMq && standaloneMq.addEventListener) {
      standaloneMq.addEventListener('change', (ev) => {
        if (ev.matches && (isIOS() || getInstalledFlag())) {
          deferredPrompt = null;
          setInstallVisible(false);
          closeModal();
        }
      });
    }

    window.addEventListener('beforeinstallprompt', (ev) => {
      ev.preventDefault();
      deferredPrompt = ev;
      setInstalledFlag(false);
      setInstallVisible(true);
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      setInstalledFlag(true);
      setInstallVisible(false);
      closeModal();
    });

    btn.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice.catch(() => null);
        deferredPrompt = null;
        if (choice && choice.outcome === 'accepted') {
          setInstalledFlag(true);
          setInstallVisible(false);
        }
        return;
      }

      if (isIOS()) {
        openModal('V Safariju tapni ikono Deli (Share) na spodnji vrstici in izberi »Dodaj na začetni zaslon«.');
        return;
      }

      if (isStandalone()) {
        openModal('Če si Nebesni Radar odprl znotraj druge aplikacije (npr. zbirke), tapni meni (⋮) in izberi »Odpri v brskalniku«, nato pa »Namesti aplikacijo«.');
        return;
      }

      openModal('Za namestitev odpri meni brskalnika (⋮) in izberi »Namesti aplikacijo« ali »Dodaj na začetni zaslon«.');
    });

    if (modalClose) modalClose.addEventListener('click', closeModal);
    if (modal) {
      modal.addEventListener('click', (ev) => {
        if (ev.target === modal) closeModal();
      });
    }
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && modal && !modal.hidden) closeModal();
    });
  }

  // === ZAGON ===
  initPwaInstall();
  initPotdModal();
  loadSavedLocation();
  loadHeroIssPhoto();
  syncPanelCollapse();
  syncTabButtons();
  updateRadarTip();
  updateZoomUi();
  updateNext24Banner();
  renderSidePanel();
  drawRadar();
  loadAllLayers(false);
  restartComputeLoop();
  detectLocation(true);
})();
