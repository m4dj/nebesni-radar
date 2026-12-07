(() => {
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const EARTH_RADIUS_KM = 6371.0;
  const AU_KM = 149597870.7;
  const LIGHT_DAY_KM = 25902068371;
  const CACHE_MAX_AGE_MS = 2 * 60 * 60 * 1000;

  const state = {
    lat: 46.0569,
    lon: 14.5058,
    altKm: 0.3,
    filterMode: 'all', // 'visible' | 'all'
    layers: {
      stations: true,
      sat: true,
      starlink: true,
      debris: true
    },
    showStars: true,
    activeTab: 'object',
    skyMirror: true,
    compassOn: false,
    compassHeading: 0,
    hasAbsoluteOrientation: false,
    issPingOn: false,
    issAboveNotified: false,
    issSat: null,
    issNextPass: null,
    simSpeed: 1,
    simStartRealMs: 0,
    simStartSimMs: 0,
    lastRefreshTs: null,
    satellites: [],
    livePositions: [],
    starlinkSummary: null,
    starlinkAllRecords: null,
    launchesCache: null,
    neoCache: null,
    selectedId: null,
    hoveredId: null,
    selectedTrail: [],
    photoCache: new Map(),
    passesCache: new Map(),
    sweepAngle: 0,
    computeTimer: null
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
    const uid = `orbital-${Date.now()}-${Math.random().toString(36).slice(2)}@nebesni-radar`;
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nebesni Radar v2//SL',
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

  // === 2. OZVEZDJA ===
  const CONSTELLATIONS = [
    {
      name: 'Veliki voz',
      stars: [
        { ra: 11.062, dec: 61.75, mag: 1.8 }, { ra: 11.031, dec: 56.38, mag: 2.4 },
        { ra: 11.897, dec: 53.69, mag: 2.4 }, { ra: 12.257, dec: 57.03, mag: 3.3 },
        { ra: 12.900, dec: 55.96, mag: 1.8 }, { ra: 13.399, dec: 54.93, mag: 2.2 },
        { ra: 13.792, dec: 49.31, mag: 1.9 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,0],[3,4],[4,5],[5,6]]
    },
    {
      name: 'Mali voz',
      stars: [
        { ra: 2.530, dec: 89.26, mag: 2.0, label: '★ Severnica' },
        { ra: 17.537, dec: 86.59, mag: 4.3 }, { ra: 16.766, dec: 82.04, mag: 4.2 },
        { ra: 15.734, dec: 77.79, mag: 4.3 }, { ra: 14.845, dec: 74.16, mag: 2.1 },
        { ra: 15.345, dec: 71.83, mag: 3.0 }, { ra: 16.292, dec: 75.75, mag: 4.9 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,5],[5,6],[6,3]]
    },
    {
      name: 'Kasiopeja',
      stars: [
        { ra: 0.153, dec: 59.15, mag: 2.3 }, { ra: 0.675, dec: 56.54, mag: 2.2 },
        { ra: 0.945, dec: 60.72, mag: 2.2 }, { ra: 1.430, dec: 60.24, mag: 2.7 },
        { ra: 1.907, dec: 63.67, mag: 3.4 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4]]
    },
    {
      name: 'Orion',
      stars: [
        { ra: 5.920, dec: 7.41, mag: 0.5 }, { ra: 5.419, dec: 6.35, mag: 1.6 },
        { ra: 5.533, dec: -0.30, mag: 2.2 }, { ra: 5.603, dec: -1.20, mag: 1.7 },
        { ra: 5.679, dec: -1.94, mag: 1.8 }, { ra: 5.796, dec: -9.67, mag: 2.1 },
        { ra: 5.242, dec: -8.20, mag: 0.2 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,0],[2,6],[6,5],[5,4]]
    },
    {
      name: 'Labod',
      stars: [
        { ra: 20.690, dec: 45.28, mag: 1.2 }, { ra: 20.370, dec: 40.26, mag: 2.2 },
        { ra: 19.512, dec: 27.96, mag: 3.1 }, { ra: 19.750, dec: 45.13, mag: 2.9 },
        { ra: 20.770, dec: 33.97, mag: 2.5 }
      ],
      lines: [[0,1],[1,2],[3,1],[1,4]]
    },
    {
      name: 'Lev',
      stars: [
        { ra: 10.140, dec: 11.97, mag: 1.4 }, { ra: 10.122, dec: 16.76, mag: 3.5 },
        { ra: 10.333, dec: 19.84, mag: 2.2 }, { ra: 10.278, dec: 23.42, mag: 3.4 },
        { ra: 9.880, dec: 26.01, mag: 3.9 }, { ra: 9.764, dec: 23.77, mag: 3.0 },
        { ra: 11.235, dec: 20.52, mag: 2.6 }, { ra: 11.237, dec: 15.43, mag: 3.3 },
        { ra: 11.818, dec: 14.57, mag: 2.1 }
      ],
      lines: [[0,1],[1,2],[2,3],[3,4],[4,5],[2,6],[6,8],[8,7],[7,0],[6,7]]
    }
  ];

  const GUIDE_STARS = [
    { name: 'Sirij', ra: 6.752, dec: -16.71 },
    { name: 'Vega', ra: 18.616, dec: 38.78 },
    { name: 'Kapela', ra: 5.278, dec: 46.00 },
    { name: 'Arktur', ra: 14.261, dec: 19.18 },
    { name: 'Altair', ra: 19.846, dec: 8.87 }
  ];

  function raDecToHorizontal(raHours, decDeg, gmstRad, latDeg, lonDeg) {
    const lst = gmstRad + lonDeg * DEG2RAD;
    const ha = lst - raHours * 15 * DEG2RAD;
    const dec = decDeg * DEG2RAD, lat = latDeg * DEG2RAD;
    const sinAlt = Math.sin(dec) * Math.sin(lat) + Math.cos(dec) * Math.cos(lat) * Math.cos(ha);
    const elevDeg = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * RAD2DEG;
    const y = -Math.sin(ha) * Math.cos(dec);
    const x = Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(ha);
    return { azDeg: ((Math.atan2(y, x) * RAD2DEG) % 360 + 360) % 360, elevDeg };
  }

  // === 3. SONČNI VZHOD / ZAHOD IN POLKROŽNI LOK ===
  function calcSunRiseSet(date, lat, lon, isSunrise) {
    const startOfYear = new Date(date.getFullYear(), 0, 0);
    const N = Math.floor((date - startOfYear) / 86400000);
    const lngHour = lon / 15;
    const t = N + ((isSunrise ? 6 : 18) - lngHour) / 24;
    const M = (0.9856 * t) - 3.289;
    let L = M + (1.916 * Math.sin(M * DEG2RAD)) + (0.020 * Math.sin(2 * M * DEG2RAD)) + 282.634;
    L = ((L % 360) + 360) % 360;
    let RA = Math.atan(0.91764 * Math.tan(L * DEG2RAD)) * RAD2DEG;
    RA = ((RA % 360) + 360) % 360;
    RA += (Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90);
    RA /= 15;
    const sinDec = 0.39782 * Math.sin(L * DEG2RAD);
    const cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(90.833 * DEG2RAD) - (sinDec * Math.sin(lat * DEG2RAD))) / (cosDec * Math.cos(lat * DEG2RAD));
    if (cosH > 1 || cosH < -1) return null;
    let H = isSunrise ? (360 - Math.acos(cosH) * RAD2DEG) : (Math.acos(cosH) * RAD2DEG);
    H /= 15;
    const T = H + RA - (0.06571 * t) - 6.622;
    let UT = ((T - lngHour) % 24 + 24) % 24;
    const utcDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0));
    utcDate.setUTCMinutes(Math.round(UT * 60));
    return utcDate;
  }

  function drawSunArcWidget(now, sunElevDeg) {
    const rise = calcSunRiseSet(now, state.lat, state.lon, true);
    const set = calcSunRiseSet(now, state.lat, state.lon, false);
    document.getElementById('sunriseTime').textContent = rise ? formatTime(rise) : '--:--';
    document.getElementById('sunsetTime').textContent = set ? formatTime(set) : '--:--';

    const c = document.getElementById('sunArcCanvas');
    if (!c) return;
    const ctx = c.getContext('2d');
    const w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2, cy = h - 14, r = 52;

    // Nočno območje spodaj in dnevni lok zgoraj
    ctx.strokeStyle = 'rgba(136, 158, 194, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(cx - r - 18, cy); ctx.lineTo(cx + r + 18, cy); ctx.stroke();

    // Dnevni lok
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI, 0, false); ctx.stroke();

    // Položaj Sonca po dnevnem/nočnem ciklu
    let angle = Math.PI * 1.15;
    if (rise && set) {
      const nowMs = now.getTime();
      const riseMs = rise.getTime();
      const setMs = set.getTime();
      if (nowMs >= riseMs && nowMs <= setMs) {
        const frac = (nowMs - riseMs) / (setMs - riseMs);
        angle = Math.PI - frac * Math.PI; // PI -> 0 (vzhod -> zahod)
      } else {
        angle = sunElevDeg >= -10 ? (nowMs > setMs ? -0.18 : Math.PI + 0.18) : -Math.PI / 2;
      }
    }

    const sx = cx + r * Math.cos(angle);
    const sy = cy - r * Math.sin(Math.PI - angle); // lok navzgor pri dnevu
    // Popravek: v canvas koordinatah je -sin za zgoraj pri 0..PI
    const sunX = cx + r * Math.cos(angle);
    const sunY = cy + r * Math.sin(angle); // pri PI..2PI? Počakaj:
    // Za lok PI -> 2*PI (zgoraj v canvasu!): angle = PI + frac * PI!
    let arcAngle = Math.PI * 1.5;
    if (rise && set) {
      const nowMs = now.getTime(), riseMs = rise.getTime(), setMs = set.getTime();
      if (nowMs >= riseMs && nowMs <= setMs) {
        const frac = (nowMs - riseMs) / (setMs - riseMs);
        arcAngle = Math.PI + frac * Math.PI; // levo (PI) -> vrh (1.5*PI) -> desno (2*PI)
      } else {
        arcAngle = nowMs > setMs ? 2 * Math.PI + 0.2 : Math.PI - 0.2;
      }
    }
    const px = cx + r * Math.cos(arcAngle);
    const py = Math.min(h - 6, cy + r * Math.sin(arcAngle));

    ctx.fillStyle = sunElevDeg > 0 ? '#fbbf24' : (sunElevDeg > -6 ? '#fb923c' : '#64748b');
    ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
    if (sunElevDeg > -6) {
      ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
      ctx.beginPath(); ctx.arc(px, py, 10, 0, Math.PI * 2); ctx.fill();
    }

    ctx.font = '10px system-ui'; ctx.fillStyle = '#889ec2'; ctx.textAlign = 'center';
    ctx.fillText(sunElevDeg < -4 ? '🌙 ČAS ZA OPAZOVANJE' : '☀️ DNEVNA SVETLOBA', cx, 12);
  }

  // === 4. LUNA IN DOGODKI ===
  function getMoonPhaseInfo(date) {
    const refNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0), synodic = 29.530588853;
    const age = (((date.getTime() - refNewMoon) / 86400000 % synodic) + synodic) % synodic;
    const frac = age / synodic;
    const illum = Math.round((1 - Math.cos(frac * 2 * Math.PI)) / 2 * 100);
    let emoji = '🌑', name = 'Mlaj (temno nebo!)';
    if (frac >= 0.05 && frac < 0.22) { emoji = '🌒'; name = 'Rastoči krajec'; }
    else if (frac < 0.28) { emoji = '🌓'; name = 'Prvi krajec'; }
    else if (frac < 0.46) { emoji = '🌔'; name = 'Rastoča luna'; }
    else if (frac < 0.54) { emoji = '🌕'; name = 'Polna luna'; }
    else if (frac < 0.72) { emoji = '🌖'; name = 'Padajoča luna'; }
    else if (frac < 0.78) { emoji = '🌗'; name = 'Zadnji krajec'; }
    else if (frac < 0.95) { emoji = '🌘'; name = 'Padajoči krajec'; }
    return { emoji, name, illum };
  }

  const ASTRONOMICAL_EVENTS = [
    { id: 'geminids-2026', title: '🌠 Meteorski dež Geminidi (vrhunec!)', start: '2026-12-13T21:00:00', end: '2026-12-14T04:00:00', dateLabel: '13.–14. december 2026 (po 21. uri)', where: 'Ozvezdje Dvojčkov (vzhod/jugovzhod).', desc: 'Najmočnejši meteorski dež leta! Luna bo ozek krajec – idealno temno nebo za desetine utrinkov na uro.' },
    { id: 'ursids-2026', title: '❄️ Meteorski dež Urzidi', start: '2026-12-22T22:00:00', end: '2026-12-23T03:00:00', dateLabel: '22.–23. december 2026', where: 'Okrog Malega voza (proti severu).', desc: 'Zimski solsticijski dež (5–10 utrinkov na uro) v smeri Severnice.' },
    { id: 'quadrantids-2027', title: '✨ Meteorski dež Kvadrantidi', start: '2027-01-03T23:00:00', end: '2027-01-04T05:00:00', dateLabel: '3.–4. januar 2027', where: 'Severovzhodno nebo.', desc: 'Močan januarski meteorski dež z modrikastimi utrinki.' },
    { id: 'lunar-feb-2027', title: '🌑 Polsenčni Lunin mrk', start: '2027-02-20T22:15:00', end: '2027-02-21T02:10:00', dateLabel: '20.–21. februar 2027 (vrh 00:12)', where: 'Visoko na južnem nebu.', desc: 'Luna potuje skozi zunanjo Zemljino senco in rahlo potemni.' },
    { id: 'solar-aug-2027', title: '☀️ Delni Sončev mrk v Sloveniji!', start: '2027-08-02T10:00:00', end: '2027-08-02T12:30:00', dateLabel: '2. avgust 2027 (dopoldne)', where: 'Proti Soncu – OBVEZNO z zaščitnimi očali!', desc: 'Redek nebesni spektakel: v Sloveniji bo Luna zakrila velik del Sonca.' },
    { id: 'perseids-2027', title: '🌠 Poletni utrinki Perzeidi', start: '2027-08-12T22:30:00', end: '2027-08-13T04:00:00', dateLabel: '12.–13. avgust 2027', where: 'Po celem nebu (izvir iz Kasiopeje).', desc: 'Priljubljene poletne zvezde padalice ("Solze sv. Lovrenca").' }
  ];

  // === 5. ZVOK ===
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

  // === 6. KLASIFIKACIJA IN OPISI OBJEKTOV ===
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
    if (layerCat === 'starlink' || u.includes('STARLINK')) return { emoji: '🚂', layerCat: 'starlink', typeLabel: 'Starlink satelit', wikiQuery: 'Starlink', what: 'Internetni satelit podjetja SpaceX, ki pošilja hiter internet na Zemljo.', fact: 'Takoj po izstrelitvi letijo v vrsti kot svetleč "vesoljski vlakec"!' };
    if (u.includes('NOAA') || u.includes('METOP') || u.includes('METEOR') || u.includes('FENGYUN')) return { emoji: '☁️', layerCat: 'sat', typeLabel: 'Vremenski satelit', wikiQuery: u.includes('NOAA') ? 'NOAA-19' : 'Weather satellite', what: 'Vremenski satelit, ki s kamerami spremlja oblake, nevihte in oceane.', fact: 'Brez njih vremenske napovedi ne bi bile niti približno tako natančne.' };
    if (u.includes('SENTINEL') || u.includes('LANDSAT') || u.includes('TERRA') || u.includes('AQUA') || u.includes('ENVISAT') || u.includes('ALOS')) return { emoji: '🌍', layerCat: 'sat', typeLabel: 'Opazovalni satelit', wikiQuery: u.includes('SENTINEL') ? 'Copernicus Programme' : 'Earth observation satellite', what: 'Vesoljski fotograf, ki spremlja gozdove, ledenike, poplave in mesta.', fact: 'Evropski sateliti Sentinel zaznajo celo milimetrske premike tal.' };
    if (layerCat === 'debris') return { emoji: '🔥', layerCat: 'debris', typeLabel: 'Vesoljski odpad / del rakete', wikiQuery: 'Space debris', what: 'Prazna stopnja rakete ali odslužen del opreme, ki še vedno kroži okrog Zemlje.', fact: 'Ker so stare raketne stopnje velike in kovinske, na nebu zelo močno odbijajo sončno svetlobo!' };
    return { emoji: '🛰️', layerCat: 'sat', typeLabel: 'Aktivni satelit', wikiQuery: 'Artificial satellite', what: 'Znanstveni, komunikacijski ali opazovalni satelit na tihi poti visoko nad atmosfero.', fact: 'Kar vidiš na nebu, ni njegova lučka, temveč odsev Sonca na sončnih celicah.' };
  }

  // === 7. ASTRO MATEMATIKA ===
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

  // === 8. CELESTRAK ZDRUŽENO NALAGANJE VSEH SLOJEV ===
  async function fetchCelesTrakGroup(group, forceFresh = false) {
    const cacheKey = `celestrak_v3_${group}`;
    let staleBackup = null;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.data)) {
          if (!forceFresh && Date.now() - parsed.ts < CACHE_MAX_AGE_MS) return { records: parsed.data, cachedAt: parsed.ts };
          staleBackup = { records: parsed.data, cachedAt: parsed.ts };
        }
      }
    } catch (_) {}

    try {
      const resp = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=json`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      let records = await resp.json();
      if (group === 'starlink') {
        state.starlinkAllRecords = records;
        // Shranimo najnižjih 140 (vlakci) + 40 razporejenih za lep prikaz na radarju
        const sorted = [...records].sort((a, b) => (b.MEAN_MOTION || 0) - (a.MEAN_MOTION || 0));
        records = sorted.slice(0, 180);
      } else {
        records = records.slice(0, 180);
      }
      const ts = Date.now();
      try { localStorage.setItem(cacheKey, JSON.stringify({ ts, data: records })); } catch (_) {}
      return { records, cachedAt: ts };
    } catch (err) {
      if (staleBackup) return staleBackup;
      throw err;
    }
  }

  function updateRefreshHeader() {
    const el = document.getElementById('refreshInfo');
    if (!state.lastRefreshTs) return;
    const last = new Date(state.lastRefreshTs);
    const next = new Date(state.lastRefreshTs + CACHE_MAX_AGE_MS);
    el.textContent = `🔄 Osveženo: ${formatTime(last)} · Naslednja: ${formatTime(next)}`;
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
    document.getElementById('countBadge').textContent = 'Nalagam sloje...';
    const ok = await ensureSatelliteJs();
    if (!ok) {
      document.getElementById('countBadge').textContent = 'Napaka knjižnice';
      return;
    }

    try {
      // Vzporedno naložimo Postaje, Najsvetlejše, Vremenske/Aktivne in Starlinke
      const results = await Promise.allSettled([
        fetchCelesTrakGroup('stations', forceFresh),
        fetchCelesTrakGroup('visual', forceFresh),
        fetchCelesTrakGroup('weather', forceFresh),
        fetchCelesTrakGroup('starlink', forceFresh)
      ]);

      const mapById = new Map();
      let oldestTs = Date.now();
      const groupTags = ['stations', 'visual', 'weather', 'starlink'];

      results.forEach((res, idx) => {
        if (res.status !== 'fulfilled') return;
        const { records, cachedAt } = res.value;
        if (cachedAt && cachedAt < oldestTs) oldestTs = cachedAt;
        const srcTag = groupTags[idx];

        const maxTake = srcTag === 'starlink' ? 120 : 140;
        for (const omm of records.slice(0, maxTake)) {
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
      state.lastRefreshTs = oldestTs;
      updateRefreshHeader();
      updateIssTopStrip();
      recomputePositions();
      renderSidePanel();
    } catch (err) {
      document.getElementById('countBadge').textContent = 'Napaka povezave';
    }
  }

  // === 9. STALNI ISS INDIKATOR ===
  function updateIssTopStrip() {
    const strip = document.getElementById('issStrip');
    const txt = document.getElementById('issStripText');
    const act = document.getElementById('issStripActions');
    if (!state.issSat || typeof satellite === 'undefined') {
      txt.innerHTML = '🚀 <strong>ISS:</strong> Podatki postaje trenutno niso na voljo.';
      act.innerHTML = ''; return;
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
      txt.innerHTML = `🚀 <strong>ISS JE VIDNA ZDAJ!</strong> Smer ${azimuthToCompass(liveAz)} (${liveAz.toFixed(1)}°), višina ${liveElev.toFixed(1)}°`;
      act.innerHTML = `<button class="btn-sm active-pink" id="stripShowIssBtn">Pokaži na radarju</button>`;
    } else if (state.issNextPass) {
      strip.classList.remove('live-now');
      const p = state.issNextPass;
      const prefix = liveElev >= 5 ? `🛰️ ISS nad obzorjem (${liveElev.toFixed(0)}°, podnevi/v senci) · ` : '';
      txt.innerHTML = `🚀 ${prefix}<strong>Naslednji viden prelet ISS:</strong> ${formatDayLabel(p.start)} ob <strong>${formatTime(p.start)}</strong> (${formatRelativeTime(p.start)}) · ${p.startDir} → ${p.endDir}, maks. ${p.maxElev}°`;
      act.innerHTML = `<button class="btn-sm" id="stripShowIssBtn">Podrobnosti</button><button class="btn-sm active" id="stripCalIssBtn">📅 Koledar</button>`;
    } else {
      strip.classList.remove('live-now');
      txt.innerHTML = `🚀 <strong>ISS:</strong> V naslednjih 7 dneh ni ugodnega večernega/jutranjega vidnega prehoda.`;
      act.innerHTML = `<button class="btn-sm" id="stripShowIssBtn">Podrobnosti ISS</button>`;
    }

    const showBtn = document.getElementById('stripShowIssBtn');
    if (showBtn) showBtn.addEventListener('click', () => {
      selectSatellite(state.issSat.id, true);
    });
    const calBtn = document.getElementById('stripCalIssBtn');
    if (calBtn && state.issNextPass) calBtn.addEventListener('click', () => {
      const p = state.issNextPass;
      downloadIcsEvent(`🚀 Prelet ISS (${p.startDir} → ${p.endDir}, ${p.maxElev}°)`, p.start, p.end,
        `ISS bo vidna od ${formatTime(p.start)} do ${formatTime(p.end)}. Smer: ${p.startDir} → ${p.endDir}, maks. ${p.maxElev}°.`, 'iss-prelet.ics');
    });
  }

  // === 10. PRERAČUN POLOŽAJEV V ŽIVO ===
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

    const sunEl = document.getElementById('sunStatus');
    if (sunLook.elevDeg > 0) sunEl.textContent = `☀️ Dan (Sonce ${sunLook.elevDeg.toFixed(0)}°)`;
    else if (sunLook.elevDeg >= -4) sunEl.textContent = `🌅 Zgodnji mrak (${sunLook.elevDeg.toFixed(1)}°)`;
    else if (sunLook.elevDeg >= -12) sunEl.textContent = `🌆 Mrak – idealno za satelite!`;
    else sunEl.textContent = `🌌 Temna noč (${sunLook.elevDeg.toFixed(1)}°)`;

    document.getElementById('clockStatus').textContent =
      (state.simSpeed > 1 ? `⏩ ${state.simSpeed}× · ` : '') + now.toLocaleTimeString('sl-SI');

    const visibleList = [];
    for (const sat of state.satellites) {
      // Filtriraj po slojih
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

    // ISS Ping
    if (state.issSat && state.simSpeed === 1) {
      const issNow = propagateSingleSat(state.issSat, now);
      if (issNow && issNow.elevDeg >= 5 && !state.issAboveNotified) {
        state.issAboveNotified = true; updateIssTopStrip();
        if (state.issPingOn) playRadarPing(true);
      } else if (issNow && issNow.elevDeg < 1 && state.issAboveNotified) {
        state.issAboveNotified = false; updateIssTopStrip();
      }
    }

    // Posodobi žive številke v kartici izbranega objekta (tudi če je za obzorjem!)
    if (state.selectedId && state.activeTab === 'object') {
      updateSelectedTrail(now, observerGd);
      const selSat = state.satellites.find(s => s.id === state.selectedId);
      if (selSat) {
        const liveData = propagateSingleSat(selSat, now);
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
  }

  function updateSelectedTrail(now, observerGd) {
    const sat = state.satellites.find(s => s.id === state.selectedId);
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
    } catch (_) {}
    state.photoCache.set(query, null);
    return null;
  }

  // === 11. RISANJE RADARJA Z IKONICAMI ===
  const canvas = document.getElementById('radar');
  const ctx = canvas.getContext('2d');

  function skyToCanvas(azDeg, elevDeg, cx, cy, R) {
    const r = R * (1 - Math.max(-15, Math.min(90, elevDeg)) / 90);
    const angle = state.compassOn
      ? -Math.PI / 2 + (azDeg - state.compassHeading) * DEG2RAD
      : (state.skyMirror ? -Math.PI / 2 - azDeg * DEG2RAD : -Math.PI / 2 + azDeg * DEG2RAD);
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  }

  function drawSatIcon(x, y, sat) {
    const isSelected = sat.id === state.selectedId;
    const cat = sat.layerCat;
    const color = cat === 'station' ? '#f472b6' : (cat === 'debris' ? '#fb923c' : (sat.sunlit ? '#fbbf24' : '#38bdf8'));

    ctx.save();
    ctx.translate(x, y);

    if (isSelected) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
    }

    if (cat === 'station') {
      // Miniaturna ISS silhueta
      ctx.fillStyle = 'rgba(244, 114, 182, 0.25)';
      ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-7, 0); ctx.lineTo(7, 0); ctx.stroke();
      ctx.fillStyle = '#fbcfe8';
      ctx.fillRect(-6, -5, 2.6, 10);
      ctx.fillRect(3.4, -5, 2.6, 10);
      ctx.fillStyle = '#f472b6';
      ctx.fillRect(-2, -2.5, 4, 5);
    } else if (cat === 'starlink') {
      // Starlink ploščat satelit s panelom
      ctx.fillStyle = sat.sunlit ? 'rgba(251, 191, 36, 0.22)' : 'rgba(56, 189, 248, 0.16)';
      ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-5, -2); ctx.lineTo(5, 2); ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(0, 0, 2.4, 0, Math.PI * 2); ctx.fill();
    } else if (cat === 'debris') {
      // Opozorilni trikotnik za vesoljski odpad
      ctx.fillStyle = sat.sunlit ? '#fbbf24' : '#fb923c';
      ctx.beginPath();
      ctx.moveTo(0, -4.5); ctx.lineTo(4, 3.5); ctx.lineTo(-4, 3.5);
      ctx.closePath(); ctx.fill();
    } else {
      // Aktivni satelit s sončnima krilcema
      ctx.fillStyle = sat.sunlit ? 'rgba(251, 191, 36, 0.22)' : 'rgba(56, 189, 248, 0.18)';
      ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color;
      ctx.fillRect(-5.5, -1.5, 3, 3);
      ctx.fillRect(2.5, -1.5, 3, 3);
      ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawConstellations(cx, cy, R) {
    if (!state.showStars || typeof satellite === 'undefined') return;
    const gmst = satellite.gstime(getSimNow());
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();

    for (const c of CONSTELLATIONS) {
      const proj = c.stars.map(st => {
        const hz = raDecToHorizontal(st.ra, st.dec, gmst, state.lat, state.lon);
        return { ...st, ...hz, ...skyToCanvas(hz.azDeg, hz.elevDeg, cx, cy, R) };
      });
      const visibleStars = proj.filter(p => p.elevDeg > 0);
      if (visibleStars.length < 2) continue;

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)'; ctx.lineWidth = 1;
      for (const [i, j] of c.lines) {
        if (proj[i].elevDeg > -5 || proj[j].elevDeg > -5) {
          ctx.beginPath(); ctx.moveTo(proj[i].x, proj[i].y); ctx.lineTo(proj[j].x, proj[j].y); ctx.stroke();
        }
      }
      for (const st of proj) {
        if (st.elevDeg <= 0) continue;
        const sz = st.mag < 1.5 ? 2.4 : (st.mag < 2.6 ? 1.8 : 1.3);
        ctx.fillStyle = st.label ? '#fde68a' : 'rgba(226, 232, 240, 0.78)';
        ctx.beginPath(); ctx.arc(st.x, st.y, sz, 0, Math.PI * 2); ctx.fill();
        if (st.label) {
          ctx.font = 'bold 9.5px system-ui'; ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
          ctx.textAlign = 'left'; ctx.fillText(st.label, st.x + 5, st.y - 4);
        }
      }
      const avgX = visibleStars.reduce((s, p) => s + p.x, 0) / visibleStars.length;
      const avgY = visibleStars.reduce((s, p) => s + p.y, 0) / visibleStars.length;
      ctx.font = '600 9.5px system-ui'; ctx.fillStyle = 'rgba(148, 163, 184, 0.56)';
      ctx.textAlign = 'center'; ctx.fillText(c.name.toUpperCase(), avgX, avgY + 12);
    }

    for (const gs of GUIDE_STARS) {
      const hz = raDecToHorizontal(gs.ra, gs.dec, gmst, state.lat, state.lon);
      if (hz.elevDeg <= 2) continue;
      const p = skyToCanvas(hz.azDeg, hz.elevDeg, cx, cy, R);
      ctx.fillStyle = 'rgba(248, 250, 252, 0.9)'; ctx.beginPath(); ctx.arc(p.x, p.y, 2.3, 0, Math.PI * 2); ctx.fill();
      ctx.font = '9px system-ui'; ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.textAlign = 'left'; ctx.fillText(gs.name, p.x + 5, p.y + 3);
    }
    ctx.restore();
  }

  function drawRadar() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

      ctx.save();
      ctx.scale(dpr, dpr);
      const size = rect.width, cx = size / 2, cy = size / 2;
      const R = size * 0.485; // Večji krog! Strani neba so znotraj
      ctx.clearRect(0, 0, size, size);

      const grad = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R);
      grad.addColorStop(0, '#0f1d36'); grad.addColorStop(1, '#050912');
      ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

      state.sweepAngle = (state.sweepAngle + 0.012) % (Math.PI * 2);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R, state.sweepAngle, state.sweepAngle + 0.35); ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.05)'; ctx.fill();
      ctx.restore();

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)'; ctx.lineWidth = 1;
      [1, 2 / 3, 1 / 3].forEach((scale, idx) => {
        ctx.beginPath(); ctx.arc(cx, cy, R * scale, 0, Math.PI * 2); ctx.stroke();
        if (idx > 0) {
          ctx.fillStyle = 'rgba(136, 158, 194, 0.45)'; ctx.font = '10px system-ui'; ctx.textAlign = 'left';
          ctx.fillText(`${idx * 30}°`, cx + 4, cy - R * scale + 11);
        }
      });

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      [0, 90].forEach(az => {
        const p1 = skyToCanvas(az, 0, cx, cy, R), p2 = skyToCanvas(az + 180, 0, cx, cy, R);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      });

      drawConstellations(cx, cy, R);

      // Svetle oznake strani neba ZNOTRAJ kroga
      const cardinals = [
        { label: 'S', az: 0, main: true }, { label: 'SV', az: 45, main: false },
        { label: 'V', az: 90, main: true }, { label: 'JV', az: 135, main: false },
        { label: 'J', az: 180, main: true }, { label: 'JZ', az: 225, main: false },
        { label: 'Z', az: 270, main: true }, { label: 'SZ', az: 315, main: false }
      ];
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const c of cardinals) {
        if (!c.main && !state.compassOn) continue;
        const p = skyToCanvas(c.az, 0, cx, cy, R - 14);
        ctx.font = c.main ? 'bold 12px system-ui' : '10px system-ui';
        ctx.fillStyle = c.label === 'S' ? '#7dd3fc' : (c.main ? '#e2e8f0' : 'rgba(226,232,240,0.65)');
        ctx.fillText(c.label, p.x, p.y);
      }

      if (state.compassOn) {
        ctx.fillStyle = '#34d399';
        ctx.beginPath(); ctx.moveTo(cx, cy - R + 12); ctx.lineTo(cx - 5, cy - R + 2); ctx.lineTo(cx + 5, cy - R + 2); ctx.closePath(); ctx.fill();
      }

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
      ctx.restore();
    }
    requestAnimationFrame(drawRadar);
  }

  // === 12. ZAVIHKI DESNEGA PANELA ===
  function switchTab(tab, shouldScroll = true) {
    state.activeTab = tab;
    const map = {
      object: 'tabObject', starlink: 'tabStarlink', launches: 'tabLaunches',
      alerts: 'tabAlerts', voyager: 'tabVoyager', news: 'tabNews'
    };
    Object.entries(map).forEach(([k, id]) => {
      document.getElementById(id).classList.toggle('active', k === tab);
    });
    renderSidePanel();
    if (shouldScroll) {
      document.getElementById('sidePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderSidePanel() {
    if (state.activeTab === 'starlink') renderStarlinkTab();
    else if (state.activeTab === 'launches') renderLaunchesTab();
    else if (state.activeTab === 'alerts') renderAlertsTab();
    else if (state.activeTab === 'voyager') renderVoyagerTab();
    else if (state.activeTab === 'news') renderNewsTab();
    else renderObjectTab();
  }

  function renderObjectTab() {
    const box = document.getElementById('sideContent');
    const selected = state.satellites.find(s => s.id === state.selectedId);

    if (!selected) {
      const sorted = [...state.livePositions].sort((a, b) => {
        if (a.layerCat === 'station' && b.layerCat !== 'station') return -1;
        if (b.layerCat === 'station' && a.layerCat !== 'station') return 1;
        return b.elevDeg - a.elevDeg;
      }).slice(0, 6);

      box.innerHTML = `
        <div class="inspector-empty">
          <div style="font-size:2.1rem; margin-bottom:6px;">🔭</div>
          <h2>Kaj se premika po nebu?</h2>
          <p>Klikni na ikono na radarju za podrobnosti, sliko in napoved prehodov. Vklopi <strong>⏩ 20×</strong>, da takoj vidiš gibanje!</p>
          ${state.issSat ? `<button class="active-pink" id="jumpIssBtn" style="margin-bottom:10px;">🚀 Poglej Vesoljsko postajo (ISS)</button>` : ''}
          <div class="quick-list">
            <div class="quick-list-title">Trenutno najvišje nad tabo (${sorted.length})</div>
            ${sorted.length === 0
              ? `<p style="font-size:0.84rem; color:var(--muted);">${state.satellites.length ? 'S tem filtrom ni vidnega objekta. Preklopi na "🛰️ Vsi".' : 'Nalagam orbite...'}</p>`
              : sorted.map(s => `
                <button class="quick-item" data-satid="${s.id}">
                  <span>${s.info.emoji} <strong>${s.name}</strong></span>
                  <span style="font-size:0.78rem; color:var(--muted);">${azimuthToCompass(s.azDeg)} · ${s.elevDeg.toFixed(1)}°</span>
                </button>
              `).join('')}
          </div>
        </div>
      `;
      box.querySelectorAll('[data-satid]').forEach(btn => btn.addEventListener('click', () => selectSatellite(btn.dataset.satid, false)));
      const issBtn = document.getElementById('jumpIssBtn');
      if (issBtn && state.issSat) issBtn.addEventListener('click', () => selectSatellite(state.issSat.id, false));
      return;
    }

    const now = getSimNow();
    const live = propagateSingleSat(selected, now); // Vedno izračuna (tudi ko je za obzorjem!)
    const isDark = getSunLookAngles(now, { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm }, satellite.gstime(now)).elevDeg < -4;
    const info = selected.info;
    const planeRatio = live ? Math.round(live.speedKmh / 900) : 30;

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
      <div style="margin-top:10px; text-align:right;">
        <button id="clearSelBtn" class="btn-sm">← Nazaj na seznam</button>
      </div>
    `;

    document.getElementById('clearSelBtn').addEventListener('click', () => {
      state.selectedId = null; state.selectedTrail = []; renderSidePanel();
    });

    fetchWikiPhoto(info.wikiQuery).then(photo => {
      const pBox = document.getElementById('photoBox');
      if (!pBox || state.selectedId !== selected.id || state.activeTab !== 'object') return;
      pBox.innerHTML = photo
        ? `<img src="${photo.url}" alt="${selected.name}" /><span class="photo-caption">Wikipedia: ${photo.title}</span>`
        : `<div style="text-align:center; color:var(--muted); font-size:0.85rem;">🛸 Ni fotografije na Wikipediji</div>`;
    });

    setTimeout(() => {
      const pBox = document.getElementById('passesBox');
      if (!pBox || state.selectedId !== selected.id || state.activeTab !== 'object') return;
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
                <div style="font-size:0.75rem; color:var(--muted);">Smer: ${p.startDir} → ${p.endDir} · maks. ${p.maxElev}°</div>
              </div>
              <button class="btn-sm" data-calidx="${i}" title="Dodaj opomnik v koledar">📅</button>
            </div>
          `).join('')}
        `;
        pBox.querySelectorAll('[data-calidx]').forEach(btn => {
          btn.addEventListener('click', () => {
            const p = passes[Number(btn.dataset.calidx)];
            downloadIcsEvent(`🛰️ Prelet ${selected.name} (${p.maxElev}°)`, p.start, p.end,
              `Opazuj ${selected.name} od ${formatTime(p.start)} do ${formatTime(p.end)}. Smer: ${p.startDir} → ${p.endDir}, maks. ${p.maxElev}°.`, `prelet-${selected.id}.ics`);
          });
        });
      }
    }, 20);
  }

  // === ZAVIHKI: STARLINK ===
  async function renderStarlinkTab() {
    const box = document.getElementById('sideContent');
    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">🚂 Analiziram Starlink orbite in iščem nizke vlakce...</div>`;
    try {
      if (!state.starlinkSummary) {
        const { records } = await fetchCelesTrakGroup('starlink');
        const all = state.starlinkAllRecords || records;
        const lowBatch = records.filter(r => (r.MEAN_MOTION || 0) > 15.52).sort((a, b) => (b.MEAN_MOTION || 0) - (a.MEAN_MOTION || 0));
        const trains = [];
        for (const r of lowBatch) {
          const raan = r.RA_OF_ASC_NODE || 0;
          let grp = trains.find(t => Math.abs(t.raan - raan) < 6);
          if (!grp) { grp = { raan, sats: [], lead: r }; trains.push(grp); }
          grp.sats.push(r);
        }
        trains.sort((a, b) => b.sats.length - a.sats.length);
        let trainPass = null;
        if (trains.length > 0 && trains[0].sats.length >= 2) {
          try {
            const leadSat = { id: String(trains[0].lead.NORAD_CAT_ID), name: trains[0].lead.OBJECT_NAME, satrec: satellite.json2satrec(trains[0].lead) };
            trainPass = computeNextVisiblePasses(leadSat)[0] || null;
          } catch (_) {}
        }
        state.starlinkSummary = { totalCount: all.length, lowCount: lowBatch.length, topTrain: trains[0] || null, trainPass };
      }

      if (state.activeTab !== 'starlink') return;
      const sum = state.starlinkSummary;
      const trainHtml = sum.topTrain && sum.topTrain.sats.length >= 2
        ? `<div class="info-block" style="border-color:rgba(52,211,153,0.45); background:rgba(52,211,153,0.06);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
              <strong style="color:var(--green);">🚂 ZAZNAN NIZKI STARLINK VLAK!</strong>
              <span class="badge badge-hot">${sum.topTrain.sats.length} satelitov</span>
            </div>
            <p style="font-size:0.82rem; color:#cbd5e1; margin-bottom:8px;">V nižji orbiti (&lt;420 km) potuje sveža skupina (vodilni: <strong>${sum.topTrain.lead.OBJECT_NAME}</strong>).</p>
            ${sum.trainPass
              ? `<div style="font-size:0.84rem; margin-bottom:8px;">🌙 <strong>Naslednji prelet vlakca:</strong> ${formatDayLabel(sum.trainPass.start)} ob <strong>${formatTime(sum.trainPass.start)}</strong> (${sum.trainPass.startDir} → ${sum.trainPass.endDir}, maks. ${sum.trainPass.maxElev}°)</div>
                 <button class="btn-sm active-green" id="calTrainBtn">📅 Shrani opomnik za vlakec</button>`
              : `<div style="font-size:0.8rem; color:var(--muted);">V naslednjih 7 dneh ta skupina nima ugodnega mraka nad tvojo lokacijo.</div>`}
          </div>`
        : `<div class="info-block"><strong style="color:var(--accent); display:block; margin-bottom:4px;">🚂 Trenutno ni strnjenega nizkega vlakca</strong><p style="font-size:0.81rem; color:var(--muted);">Starlink vlakec je najlepše viden 1–4 dni po izstrelitvi, ko so sateliti pod 400 km.</p></div>`;

      box.innerHTML = `
        <div class="kid-box"><strong>Kaj je Starlink vlakec?</strong>SpaceX občasno izstreli ~20–24 internetnih satelitov hkrati. Prve dni po izstrelitvi letijo v svetleči vrsti kot biseri na vrvici.</div>
        <div class="metrics">
          <div class="metric"><div class="metric-label">Aktivnih Starlinkov</div><div class="metric-val">${sum.totalCount.toLocaleString('sl-SI')}</div></div>
          <div class="metric"><div class="metric-label">V nizki orbiti (&lt;420 km)</div><div class="metric-val">${sum.lowCount}</div></div>
        </div>
        ${trainHtml}
        <button class="active" id="focusStarlinkBtn" style="width:100%; padding:10px;">🚂 Na radarju poudari samo Starlinke</button>
      `;

      document.getElementById('focusStarlinkBtn').addEventListener('click', () => {
        state.layers = { stations: false, sat: false, starlink: true, debris: false };
        syncLayerButtons();
        recomputePositions();
      });

      const calTrain = document.getElementById('calTrainBtn');
      if (calTrain && sum.trainPass) {
        calTrain.addEventListener('click', () => {
          const p = sum.trainPass;
          downloadIcsEvent(`🚂 Možni Starlink vlakec (${p.maxElev}°)`, p.start, p.end,
            `Smer ${p.startDir} → ${p.endDir}, maks. ${p.maxElev}°.`, 'starlink-vlakec.ics');
        });
      }
    } catch (_) {
      box.innerHTML = `<div class="info-block" style="color:var(--danger);">Napaka pri nalaganju Starlink podatkov.</div>`;
    }
  }

  // === ZAVIHKI: IZSTRELITVE RAKET (Launch Library 2) ===
  async function renderLaunchesTab() {
    const box = document.getElementById('sideContent');
    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">🚀 Nalagam prihajajoče izstrelitve raket (NASA, SpaceX, ESA)...</div>`;

    try {
      const cacheKey = 'll2_upcoming_v1';
      let launches = state.launchesCache;
      if (!launches) {
        try {
          const raw = localStorage.getItem(cacheKey);
          if (raw) {
            const p = JSON.parse(raw);
            if (Date.now() - p.ts < 60 * 60 * 1000) launches = p.data;
          }
        } catch (_) {}
      }
      if (!launches) {
        const res = await fetch('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=8');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        launches = json.results || [];
        state.launchesCache = launches;
        try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: launches })); } catch (_) {}
      }

      if (state.activeTab !== 'launches') return;

      box.innerHTML = `
        <div class="kid-box">
          <strong>Prenos izstrelitev v živo</strong>
          Spremljaj izstrelitve raket SpaceX Falcon 9, Starship, NASA in ESA (opomba: zgodovinska raketa Falcon 1 je upokojena od 2009, danes letijo predvsem Falcon 9 in Heavy).
        </div>
        ${launches.map((l, idx) => {
          const net = new Date(l.net);
          const provider = l.launch_service_provider?.name || 'Vesoljska agencija';
          const pad = l.pad?.location?.name || '';
          const statusName = l.status?.abbrev || 'TBD';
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
          const l = launches[Number(btn.dataset.launchidx)];
          const st = new Date(l.net), en = new Date(st.getTime() + 45 * 60000);
          downloadIcsEvent(`🚀 Izstrelitev: ${l.name}`, st, en, `${l.launch_service_provider?.name || ''} · ${l.pad?.location?.name || ''}`, `izstrelitev-${l.id.slice(0,8)}.ics`);
        });
      });
    } catch (_) {
      box.innerHTML = `<div class="info-block" style="color:var(--danger);">Podatki o izstrelitvah trenutno niso dosegljivi (omejitev API-ja). Poskusi čez nekaj minut.</div>`;
    }
  }

  // === ZAVIHKI: SPACE ALERT (NASA ASTEROIDI) ===
  function getImpactNote(diamMaxM) {
    if (diamMaxM < 20) return 'Velikost avtobusa/hiše – ob morebitnem vstopu bi zgorel visoko v atmosferi kot svetel meteor (brez škode na tleh).';
    if (diamMaxM < 60) return 'Velikost zgradbe – podobno kot dogodek v Čeljabinsku (2013): močan zvočni udar v ozračju.';
    if (diamMaxM < 150) return 'Velikost nogometnega igrišča – lahko bi povzročil lokalno škodo v radiju nekaj deset km.';
    return 'Večji asteroid – planetarna obramba NASA budno spremlja njegovo orbito desetletja vnaprej.';
  }

  async function renderAlertsTab() {
    const box = document.getElementById('sideContent');
    box.innerHTML = `<div style="padding:20px; text-align:center; color:var(--muted);">⚠️ Povezujem se z NASA bazo bližnjih asteroidov (NeoWs)...</div>`;

    try {
      const today = new Date();
      const end = new Date(today.getTime() + 3 * 86400000);
      const fmt = d => d.toISOString().slice(0, 10);
      const cacheKey = `nasa_neo_${fmt(today)}`;

      let neos = state.neoCache;
      if (!neos) {
        try {
          const raw = localStorage.getItem(cacheKey);
          if (raw) {
            const p = JSON.parse(raw);
            if (Date.now() - p.ts < 6 * 3600 * 1000) neos = p.data;
          }
        } catch (_) {}
      }

      if (!neos) {
        const url = `https://api.nasa.gov/neo/rest/v1/feed?start_date=${fmt(today)}&end_date=${fmt(end)}&api_key=DEMO_KEY`;
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        const flat = Object.values(json.near_earth_objects || {}).flat();
        neos = flat.sort((a, b) => {
          const da = parseFloat(a.close_approach_data?.[0]?.miss_distance?.kilometers || 1e12);
          const db = parseFloat(b.close_approach_data?.[0]?.miss_distance?.kilometers || 1e12);
          return da - db;
        }).slice(0, 8);
        state.neoCache = neos;
        try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data: neos })); } catch (_) {}
      }

      if (state.activeTab !== 'alerts') return;

      box.innerHTML = `
        <div class="kid-box">
          <strong>⚠️ Space Alert: Bližnji mimoleti (naslednje 3 dni)</strong>
          Uradni podatki NASA o asteroidih, ki te dni letijo mimo Zemlje. <em>Opomba: 1 lunina razdalja (LD) = 384.400 km (razdalja do Lune).</em>
        </div>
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
              <div style="font-size:0.77rem; color:var(--muted);">💥 <em>Kaj bi pomenil trk?</em> ${getImpactNote(dMax)}</div>
            </div>
          `;
        }).join('')}
      `;
    } catch (_) {
      box.innerHTML = `<div class="info-block" style="color:var(--danger);">NASA NeoWs API je trenutno zaseden (omejitev DEMO ključa). Poskusi pozneje.</div>`;
    }
  }

  // === ZAVIHKI: VOYAGER 1 (ŽIVI ŠTEVEC + ZEMLJEVID) ===
  function getVoyager1LiveStats() {
    const now = new Date();
    const launch = new Date('1977-09-05T12:56:00Z');
    // Referenca: 18. nov 2026 10:16 UTC = 1 svetlobni dan od Zemlje (25,902,068,371 km)
    // Oddaljenost od Sonca ~ 25,817,000,000 km dne 7. dec 2026 00:00 UTC (+16.918 km/s)
    const refSunMs = Date.UTC(2026, 11, 7, 0, 0, 0);
    const dtSunSec = (now.getTime() - refSunMs) / 1000;
    const distSunKm = 25817000000 + dtSunSec * 16.918;

    // Izračun položaja Zemlje okrog Sonca za realistično letno nihanje razdalje od Zemlje
    const jd = now.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
    const g = (((357.528 + 0.9856003 * n) % 360 + 360) % 360) * DEG2RAD;
    const sunLon = (280.460 + 0.9856474 * n + 1.915 * Math.sin(g)) * DEG2RAD;
    const earthHelioLon = sunLon + Math.PI;
    // Voyager 1 smer v ekliptiki: lon ~ 256°, lat ~ +35°
    const vLon = 256 * DEG2RAD, vLat = 35 * DEG2RAD;
    const cosAngle = Math.cos(vLat) * Math.cos(earthHelioLon - vLon);
    const distEarthKm = distSunKm - AU_KM * cosAngle;

    const signalHours = distEarthKm / 299792.458 / 3600;
    const missionDays = Math.floor((now - launch) / 86400000);
    const missionYears = Math.floor(missionDays / 365.2425);
    const remDays = Math.floor(missionDays % 365.2425);

    return {
      distEarthKm,
      distEarthAu: distEarthKm / AU_KM,
      lightDays: distEarthKm / LIGHT_DAY_KM,
      distSunKm,
      distSunAu: distSunKm / AU_KM,
      speedKmh: 60905,
      signalHours,
      missionText: `${missionYears} let, ${remDays} dni`
    };
  }

  function renderVoyagerTab() {
    const box = document.getElementById('sideContent');
    const v = getVoyager1LiveStats();

    const sigH = Math.floor(v.signalHours);
    const sigM = Math.floor((v.signalHours - sigH) * 60);
    const sigS = Math.floor(((v.signalHours - sigH) * 60 - sigM) * 60);

    box.innerHTML = `
      <div class="photo-box">
        <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/d/d2/Voyager_spacecraft_model.png/640px-Voyager_spacecraft_model.png" alt="Voyager 1" onerror="this.style.display='none'"/>
        <span class="photo-caption">NASA / JPL Voyager 1</span>
      </div>

      <div class="kid-box">
        <strong>🛸 Najbolj oddaljen človeški izdelek v vesolju!</strong>
        Izstreljen 5. septembra 1977. Prav <strong>18. novembra 2026</strong> je dosegel zgodovinski mejnik: <strong>1 svetlobni dan od Zemlje</strong>! Svetloba (in radijski signal) potrebuje cel dan, da pride do njega.
      </div>

      <div class="voyager-map">
        <div style="font-size:0.74rem; color:var(--muted); margin-bottom:6px; text-transform:uppercase;">Zemljevid poti v medzvezdni prostor (v AU)</div>
        <svg viewBox="0 0 380 78" style="width:100%; height:auto; display:block;">
          <line x1="20" y1="42" x2="355" y2="42" stroke="#1f3050" stroke-width="2"/>
          <line x1="20" y1="42" x2="345" y2="42" stroke="#fbbf24" stroke-width="2" stroke-dasharray="4 3"/>
          <circle cx="20" cy="42" r="8" fill="#fbbf24"/>
          <text x="20" y="65" fill="#fbbf24" font-size="8.5" text-anchor="middle">Sonce</text>
          <circle cx="44" cy="42" r="3.5" fill="#38bdf8"/>
          <text x="44" y="25" fill="#38bdf8" font-size="8" text-anchor="middle">Zemlja (1)</text>
          <circle cx="88" cy="42" r="4.5" fill="#fdba74"/>
          <text x="88" y="65" fill="#94a3b8" font-size="8" text-anchor="middle">Jupiter</text>
          <circle cx="145" cy="42" r="4" fill="#fde68a"/>
          <text x="145" y="25" fill="#94a3b8" font-size="8" text-anchor="middle">Saturn</text>
          <circle cx="215" cy="42" r="3.5" fill="#60a5fa"/>
          <text x="215" y="65" fill="#94a3b8" font-size="8" text-anchor="middle">Neptun (30)</text>
          <line x1="280" y1="22" x2="280" y2="58" stroke="#f472b6" stroke-width="1.5" stroke-dasharray="2 2"/>
          <text x="280" y="16" fill="#f472b6" font-size="8" text-anchor="middle">Heliopavza (121)</text>
          <circle cx="348" cy="42" r="5" fill="#34d399"/>
          <text x="342" y="24" fill="#34d399" font-size="8.5" font-weight="bold" text-anchor="middle">Voyager 1 (~${Math.round(v.distSunAu)})</text>
        </svg>
      </div>

      <div class="metrics">
        <div class="metric" style="grid-column: span 2;">
          <div class="metric-label">Oddaljenost od Zemlje (v živo)</div>
          <div class="voyager-counter" id="voyEarthKm">${Math.round(v.distEarthKm).toLocaleString('sl-SI')} km</div>
          <div class="metric-hint" id="voyEarthSub">${v.distEarthAu.toFixed(4)} AU · ${v.lightDays.toFixed(5)} svetlobnega dneva</div>
        </div>
        <div class="metric">
          <div class="metric-label">Oddaljenost od Sonca</div>
          <div class="metric-val" id="voySunKm">${(v.distSunKm / 1e9).toFixed(4)} mrd km</div>
          <div class="metric-hint" id="voySunAu">${v.distSunAu.toFixed(3)} AU</div>
        </div>
        <div class="metric">
          <div class="metric-label">Hitrost (glede na Sonce)</div>
          <div class="metric-val">${v.speedKmh.toLocaleString('sl-SI')} km/h</div>
          <div class="metric-hint">16,92 km vsako sekundo!</div>
        </div>
        <div class="metric">
          <div class="metric-label">Čas signala (1 smer)</div>
          <div class="metric-val" id="voySignal">${sigH}h ${String(sigM).padStart(2,'0')}m ${String(sigS).padStart(2,'0')}s</div>
          <div class="metric-hint">Svetlobna hitrost</div>
        </div>
        <div class="metric">
          <div class="metric-label">Čas potovanja</div>
          <div class="metric-val">${v.missionText}</div>
          <div class="metric-hint">Od 5. septembra 1977</div>
        </div>
      </div>
    `;
  }

  // === ZAVIHKI: NOVIČKE ===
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
        if (diffDays <= 0) badge = `<span class="badge badge-hot">✨ AKTIVNO ZDAJ!</span>`;
        else if (diffDays <= 10) badge = `<span class="badge badge-visible">🔥 Čez ${diffDays} dni!</span>`;
        return `<div class="event-card"><div class="event-top"><div class="event-title">${ev.title}</div>${badge}</div><div class="event-meta">📅 ${ev.dateLabel} · 🧭 ${ev.where}</div><div class="event-desc">${ev.desc}</div><button class="btn-sm" data-evidx="${idx}">📅 Dodaj v koledar</button></div>`;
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
    switchTab('object', shouldScroll);
    const observerGd = { longitude: state.lon * DEG2RAD, latitude: state.lat * DEG2RAD, height: state.altKm };
    updateSelectedTrail(getSimNow(), observerGd);
    renderSidePanel();
  }

  // === 13. FULLSCREEN, KOMPAS, SLOJI, DOGODKI ===
  function syncLayerButtons() {
    document.getElementById('layerStations').classList.toggle('active', state.layers.stations);
    document.getElementById('layerSats').classList.toggle('active', state.layers.sat);
    document.getElementById('layerStarlink').classList.toggle('active', state.layers.starlink);
    document.getElementById('layerDebris').classList.toggle('active', state.layers.debris);
    document.getElementById('starsBtn').classList.toggle('active', state.showStars);
  }

  function toggleFullscreen() {
    const card = document.getElementById('radarCard');
    const btn = document.getElementById('fullscreenBtn');
    const isFs = Boolean(document.fullscreenElement) || card.classList.contains('is-fullscreen');

    if (isFs) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      card.classList.remove('is-fullscreen');
      btn.textContent = '⛶';
    } else {
      card.classList.add('is-fullscreen');
      btn.textContent = '✕';
      if (card.requestFullscreen) {
        card.requestFullscreen().catch(() => {});
      }
    }
  }

  document.addEventListener('fullscreenchange', () => {
    const card = document.getElementById('radarCard');
    const btn = document.getElementById('fullscreenBtn');
    if (!document.fullscreenElement && card.classList.contains('is-fullscreen')) {
      card.classList.remove('is-fullscreen');
      btn.textContent = '⛶';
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
      state.compassOn = false; btn.classList.remove('active-green'); hud.classList.remove('show'); mirrorBtn.style.display = 'block'; return;
    }
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        if (await DeviceOrientationEvent.requestPermission() !== 'granted') { alert('Dovoljenje za kompas ni bilo odobreno.'); return; }
      } catch (_) { alert('Za kompas je potrebna HTTPS povezava.'); return; }
    }
    if (!window.DeviceOrientationEvent) { alert('Naprava ne podpira kompasa.'); return; }
    state.compassOn = true; btn.classList.add('active-green'); hud.classList.add('show'); mirrorBtn.style.display = 'none';
    window.addEventListener('deviceorientationabsolute', e => handleOrientationEvent(e, true));
    window.addEventListener('deviceorientation', e => handleOrientationEvent(e, false));
  }

  function restartComputeLoop() {
    if (state.computeTimer) clearInterval(state.computeTimer);
    state.computeTimer = setInterval(() => {
      recomputePositions();
      // Če je odprt zavihek Voyager 1, v živo posodabljamo števec vsako sekundo
      if (state.activeTab === 'voyager') {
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
    canvas.style.cursor = hit ? 'pointer' : 'crosshair';
  });
  canvas.addEventListener('click', e => { const hit = findNearestSat(e.clientX, e.clientY); if (hit) selectSatellite(hit.id, false); });

  // Zavihki (samodejno skrolajo na kartico)
  document.getElementById('tabObject').addEventListener('click', () => switchTab('object', true));
  document.getElementById('tabStarlink').addEventListener('click', () => switchTab('starlink', true));
  document.getElementById('tabLaunches').addEventListener('click', () => switchTab('launches', true));
  document.getElementById('tabAlerts').addEventListener('click', () => switchTab('alerts', true));
  document.getElementById('tabVoyager').addEventListener('click', () => switchTab('voyager', true));
  document.getElementById('tabNews').addEventListener('click', () => switchTab('news', true));

  // Sloji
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
    ['layerStations', 'stations'],
    ['layerSats', 'sat'],
    ['layerStarlink', 'starlink'],
    ['layerDebris', 'debris']
  ].forEach(([btnId, key]) => {
    document.getElementById(btnId).addEventListener('click', () => {
      state.layers[key] = !state.layers[key];
      syncLayerButtons();
      recomputePositions();
      if (!state.selectedId && state.activeTab === 'object') renderSidePanel();
    });
  });

  document.getElementById('starsBtn').addEventListener('click', () => {
    state.showStars = !state.showStars;
    syncLayerButtons();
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
  });

  document.getElementById('liveCamBtn').addEventListener('click', () => {
    window.open('https://www.youtube.com/@NASA/streams', '_blank', 'noopener');
  });

  document.getElementById('refreshDataBtn').addEventListener('click', () => {
    loadAllLayers(true);
  });

  document.getElementById('gpsBtn').addEventListener('click', () => {
    if (!navigator.geolocation) { alert('Brskalnik ne podpira GPS lokacije.'); return; }
    document.getElementById('locBadge').textContent = '📍 Iščem...';
    navigator.geolocation.getCurrentPosition(
      pos => {
        state.lat = pos.coords.latitude; state.lon = pos.coords.longitude;
        state.altKm = (pos.coords.altitude || 300) / 1000;
        state.passesCache.clear(); state.issNextPass = null; state.starlinkSummary = null;
        document.getElementById('locBadge').textContent = `📍 Lokacija (${state.lat.toFixed(2)}°, ${state.lon.toFixed(2)}°)`;
        updateIssTopStrip(); recomputePositions(); renderSidePanel();
      },
      () => {
        document.getElementById('locBadge').textContent = `📍 Ljubljana (${state.lat.toFixed(2)}°, ${state.lon.toFixed(2)}°)`;
        alert('Dostop do GPS ni bil odobren (uporabljena je Ljubljana).');
      }
    );
  });

  // === ZAGON ===
  renderSidePanel();
  drawRadar();
  loadAllLayers(false);
  restartComputeLoop();
})();
