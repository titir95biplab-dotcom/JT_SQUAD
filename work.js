// Shift mode: during a checked-in shift only calls, messages and WhatsApp stay open on the staff member's phone.
// The blocking itself is done by the Android app (JT-Squad-App, window.JTWork); a web page or an installed web app cannot do it.
// Nobody gets past the consent + permission page (gate): no Allow, no JT Squad. With `need` on, Android web gets only the "get the app" page.
// This file: the consent + permission screens, start/stop with the shift, and the admin's "Phones" tab.
// Data: settings/workmode {off, need, brk, brkH: break minutes for a full and a half day}   work_phones/{uid} {web, apk, consent, perm, now, tries, unlockUntil, exempt, maps, half: half-day staff, brk: own break minutes, null = as the day, cant: when they said this phone has no overlay switch, kot: has the KOT tab, rider: phone number of the delivery boy whose Delivery tab this person has,
//   asks: [{p: package, n: name, at}] apps this person asked for (written by the phone), apps: {package: {s: 'yes' | 'no', n, at, ask: which request it answers}} (written by the admin)}
export const APK = 'https://juicetherapy.pages.dev/jt-squad.apk';
const TEXT_V = 1;                       // raise it when the consent text changes: everyone is asked again
const NEWEST = 3;                       // versionCode of the APK above: older ones are asked to update
const STAFF = ['member', 'fulltime', 'manager'];

export function setupWork(x) {
    const { db, auth, fs, OUTLETS, cfg, trSub, toast, esc } = x;
    const { doc, collection, query, where, onSnapshot, setDoc } = fs;
    const $ = id => document.getElementById(id), N = () => window.JTWork;
    let begun = 0, S = null, me = null, D = null, meUid = '', shift = null, known = false, sig = '', agreed = false, said = '';
    const phone = () => { try { return JSON.parse(N().state()); } catch (e) { return {}; } };
    const ready = p => !!(p.usage && p.overlay && p.loc && p.battery && p.note);
    const on = () => S && !S.off && D && !D.exempt;
    const yes = () => D && D.consent && D.consent.s === 'yes' && D.consent.v === TEXT_V;
    // break minutes: the person's own number, else the one for a half or a full day. The phone takes it at Check In
    const dayBrk = (s, half) => half ? (s.brkH != null ? +s.brkH : Math.min(15, +s.brk || 0)) : +s.brk || 0, brkOf = (s, d) => d.brk != null ? +d.brk : dayBrk(s, !!d.half);
    const mins = ms => Math.max(1, Math.round(ms / 60000));
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), droid = /Android/.test(navigator.userAgent) || (/Linux/.test(navigator.platform) && navigator.maxTouchPoints > 1);   // the second one: Chrome's "Desktop site"

    css();

    // ── on the staff member's phone ──
    function member(d) {
        if (!STAFF.includes(d.role)) return; me = d;
        if (meUid !== d.uid) { meUid = d.uid; D = null; shift = null; known = false; sig = ''; agreed = false; said = ''; }
        trSub('wmSet', () => onSnapshot(doc(db, 'settings', 'workmode'), META, s => { if (unsure(s)) return; S = s.exists() ? s.data() : {}; step(); }, () => { S = S || {}; step(); }));
        trSub('wmMine:' + d.uid, () => onSnapshot(doc(db, 'work_phones', d.uid), META, s => { if (unsure(s)) return; D = s.exists() ? s.data() : {}; step(); report(); }, () => { D = D || {}; step(); }));
        step();
    }
    // "not there" counts only when the server says so: a slow line must not show the consent page to someone who has allowed everything
    const META = { includeMetadataChanges: true }, unsure = s => !s.exists() && s.metadata.fromCache;
    function leave() { me = S = D = null; staff = []; P = {}; heard = null; x.onAsks([], []); meUid = ''; tabs(); gate(''); $('wmGet')?.remove(); }   // signed out

    // which phone this is, and how JT Squad is opened on it. This is how the admin sees who already has it
    async function report() {
        if (!me || !D) return; const now = Date.now();
        if (N()) {
            const p = phone(), perm = { usage: !!p.usage, overlay: !!p.overlay, loc: !!p.loc, battery: !!p.battery, note: !!p.note }, a = D.apk || {};
            const s = JSON.stringify([perm, p.v]); if (s === said && now - (a.at || 0) < 6 * 36e5) return; said = s;
            if (a.at && now - a.at < 6 * 36e5 && a.v === p.v && a.model === p.model && JSON.stringify(Object.entries(D.perm || {}).sort()) === JSON.stringify(Object.entries(perm).sort())) return;
            return put({ apk: { first: a.first || now, at: now, v: p.v || 1, os: p.os || '', model: ((p.maker || '') + ' ' + (p.model || '')).trim() }, perm });
        }
        const w = D.web || {}; if (now - (w.at || 0) < 6 * 36e5 || said === 'web') return; said = 'web';
        let kind = matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'app' : 'browser', model = '';
        try { if (kind === 'browser' && navigator.getInstalledRelatedApps && (await navigator.getInstalledRelatedApps()).length) kind = 'app'; } catch (e) { }
        try { model = (await navigator.userAgentData.getHighEntropyValues(['model'])).model || ''; } catch (e) { }
        put({ web: { first: w.first || now, at: now, kind: w.kind === 'app' ? 'app' : kind, plat: ios ? 'ios' : droid ? 'android' : 'other', model: model || w.model || '' } });
    }
    const put = o => setDoc(doc(db, 'work_phones', me.uid), Object.assign({ uid: me.uid, name: me.name || '' }, o), { merge: true }).catch(() => { });

    // called with the running shift, or null when there is none (only when the server said so)
    function shiftIs(id, data, sure) { if (id) shift = { id, start: data.checkInTime?.toDate?.()?.getTime?.() || Date.now(), outlet: data.outlet || null }; else if (sure) shift = null; else return; known = true; step(); }

    // what this person still has to do before JT Squad opens: 'perm' = allow (in the app), 'app' = get the app (Android web), '' = nothing.
    // A manager keeps the manager panel; only My Zone (own check-in) is behind it. Whoever is on a shift from the web can still end it there.
    const panel = () => me.role === 'manager' && !window.isMyZoneActive;
    const todo = () => !me || !on() || panel() ? '' : N() ? (yes() && ready(phone()) ? '' : 'perm') : S.need && droid && known && !shift ? 'app' : '';

    function step() {
        if (!me || !S || !D) return; const n = N();
        if (n) {
            const p = phone();
            if (shift && on() && yes() && p.usage && p.overlay) {
                const j = { uid: me.uid, shift: shift.id, start: shift.start, day: new Date().toLocaleDateString('en-CA'), key: x.apiKey, shops: shift.outlet ? Object.values(OUTLETS).map(o => ({ lat: +o.lat, lng: +o.lng })) : [], radius: +cfg().radius || 200, maps: !!D.maps, apps: D.apps || {}, brk: brkOf(S, D), until: D.unlockUntil || 0 };
                const s = JSON.stringify(j); if ((s !== sig || (!p.run && Date.now() - begun > 20000)) && Date.now() - shift.start < 15.9 * 36e5) { sig = s; begun = Date.now(); j.rt = auth.currentUser?.refreshToken || ''; n.begin(JSON.stringify(j)); }
            } else if (p.run && p.uid === me.uid && (!on() || (known && !shift))) { sig = ''; n.end(); }   // known: a page that has just been opened has not heard about the shift yet, and must not stop it
        }
        card(); tabs(); const k = todo(), g = $('wmGate'); if (k) gate(k); else if (g) gate(g.dataset.k === 'perm' && on() && !panel() ? 'perm' : '');   // all allowed: the page says so, its button closes it
    }

    // The KOT tab: the kitchen screen inside JT Squad, for whom the admin has switched it on (Chrome is closed in shift mode). It works while their shift runs:
    // place and photo are checked at Check In, so no password. kot.html is made from the live kitchen screen by JT-Squad-App/kot_copy.py
    window.JTKot = { allowed: () => !!(me && D && D.kot && shift) };
    // The Delivery tab: the shop's own delivery panel (delivery.html), for whom the admin has linked to a delivery boy of the POS list. Not tied to the shift:
    // an order that is on the way must stay reachable. With the screen off the place is sent by the app itself (window.JTNative, from version 2 on).
    window.JTDelivery = { phone: () => (me && D && D.rider) || '' };
    const stale = () => N() && !((phone().v || 1) >= NEWEST);
    const old = () => N() && !(phone().v >= 2);
    function tabs() {
        kot(); const b = $('navDelivery'), t = $('memberDelivery'); if (!b || !t) return; const has = window.JTDelivery.phone(), f = t.querySelector('iframe'); b.classList.toggle('hidden', !has);
        if (f && f.dataset.who !== has) { try { f.contentWindow.JTRider.stop(); } catch (e) { } f.remove(); }
        if (!has) { t.replaceChildren(); return home(t); } place(t);
        if (old()) { if (!t.firstElementChild) t.innerHTML = `<div class="wm-wait"><i class="fas fa-motorcycle"></i><b>নতুন app লাগবে</b><span>Delivery এখন JT Squad-এর ভেতরেই। ফোন পকেটে থাকলেও location পাঠাতে নতুন app-টা একবার নামিয়ে Install করুন, আগেরটা মুছতে হবে না।</span><a class="wm-go" href="${APK}">App নামান</a><span>শিফট চলার সময় download হবে না। Check In-এর আগে করুন, বা Admin-কে ১৫ মিনিট খুলে দিতে বলুন।</span></div>`; return; }
        if (!t.querySelector('iframe')) { t.innerHTML = '<iframe title="Delivery" allow="geolocation; autoplay" src="delivery.html"></iframe>'; t.firstElementChild.dataset.who = has; }   // loaded at once, so that a new order rings on every tab
    }
    const shown = t => !t.classList.contains('hidden'), place = t => { if (shown(t)) t.style.top = Math.max(0, document.querySelector('header').getBoundingClientRect().bottom) + 'px'; }, home = t => { if (me && shown(t)) $('bottomNav').firstElementChild.click(); };
    function kot() {
        const b = $('navKot'), t = $('memberKot'); if (!b || !t) return; const has = !!(me && D && D.kot); b.classList.toggle('hidden', !has);
        if (!has) { t.replaceChildren(); return home(t); } place(t);
        if (shift) { if (!t.querySelector('iframe') && shown(t)) t.innerHTML = '<iframe src="kot.html" title="KOT"></iframe>'; }   // stays loaded behind the other tabs, so the orders are there at once
        else if (known) t.innerHTML = '<div class="wm-wait"><i class="fas fa-utensils"></i><b>KOT</b><span>Check In করলে এখানে রান্নাঘরের order দেখা যাবে।</span></div>';
    }

    // the small card on the home page
    function card() {
        const c = $('wmCard'); if (!c || !me) return; let h = '';
        if (on()) {
            if (N()) {
                const p = phone(), t = Date.now(), m = p.mode;
                if (!yes() || !ready(p)) h = row('fa-shield-halved', '#FDECEE', 'var(--melon)', 'শিফট মোড চালু করুন', yes() ? 'কিছু অনুমতি বাকি আছে' : 'Check In করার আগে একবার অনুমতি দিতে হবে', 'চালু করুন', 'gate');
                else if (!shift && dark(p)) h = row('fa-location-dot', '#FDECEE', 'var(--melon)', 'ফোনের Location বন্ধ', 'চালু না করলে Check In হবে না', 'চালু করুন', 'ask:loc');
                else if (!shift) h = row('fa-shield-halved', '#EAF6EC', 'var(--kiwi)', 'শিফট মোড তৈরি আছে', 'Check In করলে চালু হবে, শিফট শেষে নিজে বন্ধ হবে');
                else if (m === 'break') h = row('fa-mug-hot', '#FFF4DC', '#B7791F', 'Break চলছে', `${mins(p.brkEnd - t)} মিনিট বাকি, সব অ্যাপ খোলা`, 'কাজে ফিরি', 'back');
                else if (m === 'free') h = row('fa-lock-open', '#FFF4DC', '#B7791F', 'Admin খুলে দিয়েছেন', `${mins(p.until - t)} মিনিট সব অ্যাপ খোলা`);
                else if (m === 'away') h = row('fa-location-dot', '#FFF4DC', '#B7791F', 'আপনি দোকানের বাইরে', 'সব অ্যাপ খোলা, দোকানে ফিরলে আবার চালু হবে');
                else h = row('fa-shield-halved', '#EAF6EC', 'var(--kiwi)', 'শিফট মোড চলছে', openNow(), p.brkLeft > 0 ? `Break ${mins(p.brkLeft)} মিনিট` : '', 'brk');
                if (!shift && stale() && yes() && ready(p)) h += row('fa-arrow-up', '#E8F0FE', '#2456B8', 'JT Squad-এর নতুন version', 'কাজের অ্যাপ বন্ধ থাকলে Admin-কে Request করা যাবে', 'Update', 'upd');
            } else if (droid) h = row('fa-mobile-screen', '#F3ECF8', 'var(--plum-2)', D.apk ? 'JT Squad app থেকে Check In করুন' : 'JT Squad app নামান', D.apk ? 'আপনার ফোনে app install আছে' : 'শিফট মোডের জন্য ফোনে app লাগবে', D.apk ? '' : 'নামান', 'get');
        }
        if (c.dataset.h !== h) { c.dataset.h = h; c.innerHTML = h; }
    }
    const openNow = () => { const L = Object.values(D.apps || {}).filter(a => a && a.s === 'yes').map(a => esc(a.n)); return L.length ? 'Call, Messages, WhatsApp, ' + L.join(', ') + ' খোলা' : 'Call, Messages আর WhatsApp খোলা'; };
    const row = (ic, bg, col, t, s, btn, act) => `<div class="wm-card"><div class="wm-ic" style="background:${bg};color:${col}"><i class="fas ${ic}"></i></div><div class="wm-t"><b>${t}</b><span>${s}</span></div>${btn ? `<button data-wm="${act}">${btn}</button>` : ''}</div>`;

    // the phone's own Location switch: allowed for the app is not enough, with the switch off no place ever comes
    const dark = p => p.loc && p.gps === false;
    function gpsOff() { if (!N() || !dark(phone())) return false; toast('ফোনের Location বন্ধ আছে, চালু করে আবার চাপুন'); N().ask('loc'); return true; }

    // before CHECK IN: true = stop, something has to be done first
    function stops() {
        if (!S || !D) { toast('এক সেকেন্ড, আবার চাপুন'); return true; }
        if (on()) { const k = todo(); if (k) { gate(k); return true; } if (!N() && S.need && !ios) { getApp(); return true; } }
        return gpsOff();
    }

    // ── consent, then the permissions one by one ──
    const out = () => (me.role === 'manager' ? '<button class="wm-no" data-wm="panel">Manager panel-এ ফিরুন</button>' : '') + '<button class="wm-no" data-wm="out"><i class="fas fa-power-off"></i> Log out</button>';
    function gate(k) {   // 'perm', 'app', '' = close
        let g = $('wmGate'); if (!k) { if (g) g.remove(); return; }
        const p = phone(), ok = yes() || agreed; let h;
        if (k === 'app') h = `<div class="wm-hero"><div class="wm-big"><i class="fas fa-mobile-screen"></i></div><h2>JT Squad app লাগবে</h2><p>এখানে আর খোলা যাবে না</p></div><div class="wm-in">
            <p class="wm-lead">এখন থেকে শুধু JT Squad app থেকে ঢোকা যাবে।</p>${D.apk ? '<ul class="wm-ul"><li><i class="fas fa-check"></i><span><b>এই account-এ app install করা আছে।</b> ফোনের JT Squad app-টা খুলুন। App মুছে গিয়ে থাকলে নিচ থেকে আবার নামান।</span></li></ul>' : ''}
            <ul class="wm-ul"><li><i class="fas fa-1"></i><span><b>App নামান</b> চাপুন, তারপর ফাইলটা খুলুন।</span></li><li><i class="fas fa-2"></i><span>ফোন জিজ্ঞেস করলে <b>Install unknown apps</b> চালু করুন, তারপর <b>Install</b> চাপুন।</span></li><li><i class="fas fa-3"></i><span>App খুলে একই email আর password দিয়ে login করুন, তারপর <b>Allow</b> দিন।</span></li><li><i class="fas fa-4"></i><span>পুরোনো JT Squad icon-টা ফোন থেকে মুছে দিন, নাহলে দুটো একই রকম দেখাবে।</span></li></ul>
            <a href="${APK}" class="wm-go">App নামান</a>${out()}</div>`;
        else if (!ok) h = `<div class="wm-hero"><div class="wm-big"><i class="fas fa-shield-halved"></i></div><h2>শিফট মোড</h2><p>Shift mode</p></div><div class="wm-in">
            <p class="wm-lead">শিফটের সময় ফোনে শুধু এই ৩টে খোলা থাকবে:</p>
            <div class="wm-three"><div><i class="fas fa-phone"></i>Call</div><div><i class="fas fa-message"></i>Messages</div><div><i class="fab fa-whatsapp"></i>WhatsApp</div></div>
            <ul class="wm-ul"><li><i class="fas fa-play"></i><span><b>কখন চালু হয়:</b> Check In করলে, যতক্ষণ আপনি দোকানে আছেন।</span></li><li><i class="fas fa-stop"></i><span><b>কখন বন্ধ হয়:</b> শিফট শেষ করলে সব অ্যাপ নিজে থেকেই খুলে যায়। দোকানের বাইরে গেলেও খুলে যায়।</span></li>
            <li><i class="fas fa-eye"></i><span><b>Admin কী দেখেন:</b> শিফট মোড চালু কিনা, ফোনের মডেল, আর শিফটে কোন বন্ধ অ্যাপ কতবার খোলা হয়েছে।</span></li><li><i class="fas fa-user-shield"></i><span><b>কী দেখা হয় না:</b> আপনার মেসেজ, ছবি, call, পাসওয়ার্ড বা স্ক্রিনের লেখা। শিফটের বাইরে কিছুই দেখা হয় না।</span></li>
            <li><i class="fas fa-phone-volume"></i><span><b>জরুরি দরকারে:</b> call সবসময় চলবে। কাজের জন্য অন্য অ্যাপ লাগলে সেটা খুলে <b>Request</b> চাপুন, Admin খুলে দিতে পারেন।</span></li></ul>
            <p class="wm-en">During a shift at the outlet only calls, messages and WhatsApp stay open. The admin sees whether shift mode is on, your phone model, and which blocked apps were opened and how often. Your messages, photos, calls and screen are never read. It stops when the shift ends.</p>
            <p class="wm-must">Allow না দিলে JT Squad খুলবে না।</p><button class="wm-go" data-wm="yes">আমি রাজি, Allow</button>${out()}</div>`;
        else {
            const L = [['usage', 'fa-chart-simple', 'Usage access', 'লিস্টে <b>JT Squad</b> খুঁজে চালু করুন', p.usage], ['overlay', 'fa-window-restore', 'Display over other apps', '<b>JT Squad</b> চালু করুন', p.overlay], ['loc', 'fa-location-dot', 'Location', p.loc && !p.gps ? 'ফোনের Location চালু করুন' : '<b>While using the app</b> চাপুন', p.loc && p.gps], ['battery', 'fa-battery-half', 'Battery', '<b>Allow</b> চাপুন, নাহলে ফোন এটা বন্ধ করে দেয়', p.battery], ['note', 'fa-bell', 'Notification', '<b>Allow</b> চাপুন', p.note]];
            const slow = /xiaomi|redmi|poco|oppo|realme|vivo|iqoo|huawei|honor/i.test(p.maker || ''), all = ready(p) && !dark(p), next = L.find(l => !l[4]);
            h = `<div class="wm-hero sm"><h2>${all ? 'সব তৈরি' : 'অনুমতি দিন'}</h2><p>${all ? 'এবার Check In করতে পারবেন' : 'সবগুলো চালু হলে তবেই JT Squad খুলবে'}</p></div><div class="wm-in">${L.map((l, i) => `<div class="wm-p ${l[4] ? 'ok' : ''}"><div class="n">${l[4] ? '<i class="fas fa-check"></i>' : '<i class="fas ' + l[1] + '"></i>'}</div><div class="wm-t"><b>${l[2]}</b><span>${l[4] ? 'চালু আছে' : l[3]}</span></div>${l[4] ? '' : `<button data-wm="ask:${l[0]}" class="${next === l ? 'hot' : ''}">Allow</button>`}</div>`).join('')}
            ${slow ? `<div class="wm-p"><div class="n"><i class="fas fa-rotate"></i></div><div class="wm-t"><b>Autostart</b><span>${esc(p.maker)} ফোনে JT Squad-এর Autostart চালু করুন</span></div><button data-wm="ask:auto">খুলুন</button></div>` : ''}
            ${p.sdk >= 33 && !(p.usage && p.overlay) ? `<div class="wm-help"><b>সুইচটা ছাই রঙের, চাপা যাচ্ছে না?</b><br>১. ছাই সুইচটাতেই একবার চাপুন, "Restricted setting" লেখা এলে OK দিন।<br>২. নিচের বোতামে App info খুলুন, উপরে ডানদিকে ⋮ চেপে <b>Allow restricted settings</b> দিন।<br>৩. এখানে ফিরে আবার Allow চাপুন।<button data-wm="ask:app">App info খুলুন</button></div>` : ''}
            ${!p.overlay && (asked.overlay || D.cant) ? `<div class="wm-help"><b>"Feature not available" লেখা দেখাচ্ছে?</b><br>কম মেমোরির কিছু ফোনে এই সুইচ থাকে না। ${D.cant ? `Admin-কে জানানো হয়েছে (${at(D.cant)})। তিনি খুলে দিলে এই পাতা নিজে চলে যাবে।` : 'Admin-কে জানান, তিনি খুলে দিলে ঢুকতে পারবেন।<button data-wm="cant">Admin-কে জানান</button>'}</div>` : ''}
            <button class="wm-go" data-wm="done" ${all ? '' : 'disabled'}>${all ? 'ঠিক আছে' : L.filter(l => !l[4]).length + 'টা বাকি আছে'}</button>${all ? '' : out()}</div>`;
        }
        if (!g) { g = document.createElement('div'); g.id = 'wmGate'; g.className = 'bn'; document.body.appendChild(g); } g.dataset.k = k;
        if (g.dataset.h !== h) { const y = g.scrollTop; g.dataset.h = h; g.innerHTML = h; g.scrollTop = ok ? y : 0; }
    }

    function getApp(up) {
        let g = $('wmGet'); if (g) g.remove(); g = document.createElement('div'); g.id = 'wmGet'; g.className = 'bn';
        g.innerHTML = up ? `<div class="wm-sheet"><h3>নতুন version নামান</h3><p>পুরোনোটা মুছতে হবে না। Login আর অনুমতি সব থেকে যাবে।</p><ol><li><b>নামান</b> চাপুন, তারপর ফাইলটা খুলুন।</li><li><b>Update</b> চাপুন।</li><li>JT Squad আবার খুলুন।</li></ol><a href="${APK}" class="wm-go">নামান</a><button class="wm-no" data-wm="closeget">পরে</button></div>` : `<div class="wm-sheet"><h3>JT Squad app নামান</h3><p>শিফট মোড শুধু app থেকে চলে। আগে থেকে web app থাকলেও এটা লাগবে, কারণ web app অন্য অ্যাপ বন্ধ করতে পারে না।</p><ol><li><b>নামান</b> চাপুন, তারপর ফাইলটা খুলুন।</li><li>ফোন জিজ্ঞেস করলে <b>Install unknown apps</b> চালু করুন।</li><li><b>Install</b> চাপুন, app খুলে একই email আর password দিয়ে login করুন।</li></ol><a href="${APK}" class="wm-go">নামান</a><button class="wm-no" data-wm="closeget">বন্ধ করুন</button></div>`;
        document.body.appendChild(g);
    }

    document.addEventListener('click', e => {
        const b = e.target.closest('[data-wm]'); if (!b) { if (e.target.id === 'wmGet') e.target.remove(); return; } const a = b.dataset.wm;
        if (a === 'gate') gate('perm'); else if (a === 'yes') { agreed = true; put({ consent: { s: 'yes', at: Date.now(), v: TEXT_V } }); gate('perm'); }
        else if (a === 'out') { gate(''); $('logoutBtn').click(); } else if (a === 'panel') { gate(''); window.exitMyZone(); }
        else if (a === 'done') { gate(''); step(); report(); } else if (a.startsWith('ask:')) ask(a.slice(4)); else if (a === 'cant') put({ cant: Date.now() });
        else if (a === 'brk') { if (confirm('Break শুরু করবেন? সব অ্যাপ খুলে যাবে।')) N().brk(true); } else if (a === 'back') N().brk(false); else if (a === 'get') getApp(); else if (a === 'upd') getApp(true); else if (a === 'closeget') $('wmGet').remove();
        else act(a, b);
    });
    // Android shows its own question only twice; after that the switch is on the App info page
    const asked = {}; function ask(w) { asked[w] = (asked[w] || 0) + 1; N().ask((w === 'note' && asked[w] > 1) || (w === 'battery' && asked[w] > 2) ? 'app' : w); }
    const again = () => { if (!me || !N()) return; step(); report(); try { $('memberDelivery').querySelector('iframe').contentWindow.dispatchEvent(new Event('jtnative')); } catch (e) { } }; window.addEventListener('jtwork', again);
    let seen; setInterval(() => { if (document.hidden || !me || !N()) return; const d = dark(phone()); if (d !== seen) { seen = d; again(); } }, 2000);   // Location is mostly switched in the pull-down panel, which tells nobody
    setInterval(() => { if (me && N() && shift) step(); }, 20000);   // also starts shift mode again if the phone has stopped it

    // ── admin: the Phones tab ──
    let staff = [], P = {}, live = {}, A = {}; const openRows = new Set();
    function admin() {
        trSub('wmStaff', () => onSnapshot(query(collection(db, 'users'), where('role', 'in', STAFF)), s => { staff = s.docs.map(d => ({ uid: d.id, ...d.data() })).filter(u => !u.inactive); draw(); }));
        trSub('wmAll', () => onSnapshot(collection(db, 'work_phones'), s => { P = {}; s.docs.forEach(d => P[d.id] = d.data()); draw(); }));
        trSub('wmLive', () => onSnapshot(query(collection(db, 'shifts'), where('status', '==', 'active')), s => { live = {}; s.docs.forEach(d => live[d.data().userId] = { id: d.id, at: d.data().checkInTime?.toDate?.() }); draw(); }));
        trSub('wmCfg', () => onSnapshot(doc(db, 'settings', 'workmode'), s => { A = s.exists() ? s.data() : {}; draw(); }));
    }
    const at = t => { if (!t) return ''; const d = new Date(t), same = d.toDateString() === new Date().toDateString(); return (same ? 'আজ ' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ') + d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); };
    // one line about a phone: [group, colour, short word, explanation]
    function about(u) {
        const p = P[u.uid] || {}, a = p.apk, w = p.web, c = p.consent, s = live[u.uid], n = p.now || {}, t = Date.now(), miss = [['usage', 'Usage access'], ['overlay', 'Display over other apps'], ['loc', 'Location'], ['battery', 'Battery'], ['note', 'Notification']].filter(k => p.perm && !p.perm[k[0]]).map(k => k[1]);
        if (p.exempt) return ['off', 'g', 'বাদ দেওয়া', 'এর ফোনে শিফট মোড চলবে না'];
        if (!a) { if (!w) return ['none', 'g', 'এখনও খোলেনি', 'একবার JT Squad খুললেই এখানে দেখা যাবে']; if (w.plat === 'ios') return ['ios', 'g', 'iPhone', 'iPhone-এ অন্য অ্যাপ বন্ধ করা যায় না, ফোন বক্সে রাখুন']; return ['web', 'b', w.kind === 'app' ? 'Web app আছে, APK লাগবে' : 'Browser-এ খোলে, APK লাগবে', 'Web app অন্য অ্যাপ বন্ধ করতে পারে না'];
        }
        if (!c || c.v !== TEXT_V) return ['apk', 'y', 'APK আছে, Allow বাকি', 'এখনও রাজি হয়নি, app খুলতে পারবে না']; if (c.s !== 'yes') return ['bad', 'r', 'রাজি হয়নি', 'Allow দেয়নি, ' + at(c.at) + '। App খুলতে পারবে না'];
        if (p.cant && p.perm && !p.perm.overlay) return ['bad', 'r', 'ফোনে সুইচ নেই', 'জানিয়েছে, এই ফোনে "Display over other apps" পাওয়া যায় না। ঢুকতে দিতে নামে চেপে "বাধ্যতামূলক" বন্ধ করুন'];
        if (miss.length) return ['bad', 'r', 'অনুমতি বন্ধ', miss.join(', ') + ' চালু নেই'];
        if (s) {
            if (n.shift !== s.id || n.mode === 'ended') return t - (s.at || t) < 120000 ? ['ok', 'y', 'শিফট শুরু হচ্ছে', ''] : ['bad', 'r', 'শিফটে, কিন্তু মোড চালু নয়', 'web থেকে Check In করেছে, বা app বন্ধ আছে'];
            if (n.mode === 'broken') return ['bad', 'r', 'মোড কাজ করছে না', (n.usage ? '' : 'Usage access ') + (n.overlay ? '' : 'Display over other apps ') + 'বন্ধ করেছে, ' + at(n.at)];
            const old = t - n.at > 15 * 60000 ? ' · শেষ খবর ' + mins(t - n.at) + ' মিনিট আগে' : '';
            if (n.mode === 'on') return ['ok', 'k', 'শিফট মোড চলছে', (n.loc ? '' : 'Location বন্ধ · ') + 'Check In ' + at(s.at) + old];
            return ['ok', 'y', { away: 'দোকানের বাইরে, খোলা', break: 'Break চলছে', free: 'আপনি খুলে দিয়েছেন', off: 'বন্ধ' }[n.mode] || n.mode, at(n.at) + old];
        }
        return ['ok', 'k', 'তৈরি', 'Check In করলে চালু হবে'];
    }
    // the delivery boys of both outlets, as the POS admin keeps them (Admin, Deliveries). Public to read, like for the panel itself
    let boys, boysAt = 0; const SHOPS = [['pos-majherhati', 'AIzaSyDaBliTCScl1DyMc1h96Pe6_79lKWyB-VQ'], ['jt-s-pos', 'AIzaSyCbHeWurSgxdE1cYFvTGsoyzpK7PQ_1Z0o']], ten = s => String(s || '').replace(/\D/g, '').slice(-10);
    async function riders() {
        if (Date.now() - boysAt < 60000) return; boysAt = Date.now();
        const all = await Promise.all(SHOPS.map(async ([p, k]) => { try { const q = await fetch(`https://firestore.googleapis.com/v1/projects/${p}/databases/(default)/documents/settings/riders?key=${k}`, { cache: 'no-store' }); if (q.status === 404) return []; if (!q.ok) return null; return ((((await q.json()).fields || {}).list || {}).arrayValue || {}).values || []; } catch (e) { return null; } }));
        if (all.every(l => l === null)) { if (!boys) boys = null; return draw(); }
        const m = new Map(); all.flat().forEach(x => { const f = x && x.mapValue && x.mapValue.fields; if (!f || !f.phone || (f.active && f.active.booleanValue === false)) return; const ph = ten(f.phone.stringValue); if (ph.length === 10 && !m.has(ph)) m.set(ph, (f.name && f.name.stringValue) || ph); }); boys = [...m]; draw();
    }
    const rider = (u, p) => { const L = boys || [], k = p.rider || ''; return `<select data-wmrider="${u.uid}"><option value="">নেই</option>${(k && !L.some(b => b[0] === k) ? [[k, 'লিস্টে নেই'], ...L] : L).map(([ph, n]) => `<option value="${ph}" ${ph === k ? 'selected' : ''}>${esc(n)} ··${ph.slice(-4)}${ten(u.phone) === ph ? ' ✓' : ''}</option>`).join('')}</select>`; };
    // requests to open one app: the phone writes `asks`, the answer goes into `apps`. The time in `ask` (the phone's own clock) says which request was answered
    let heard = null; const ansOf = (p, k) => (p.apps || {})[k] || {};
    const pend = u => { const p = P[u.uid] || {}; return (Array.isArray(p.asks) ? p.asks : []).filter(a => a && a.p && ansOf(p, a.p).s !== 'yes' && a.at > (ansOf(p, a.p).ask || 0)).map(a => ({ u, p: a.p, n: a.n || a.p, at: a.at, id: u.uid + '|' + a.p + '|' + a.at })); };
    function answer(uid, pkg, s) {
        const p = P[uid] || {}, a = (p.asks || []).find(q => q.p === pkg), o = ansOf(p, pkg), n = (a && a.n) || o.n || pkg, who = (staff.find(u => u.uid === uid) || {}).name || '';
        one(uid, { apps: { [pkg]: { s, n, at: Date.now(), ask: Math.max((a && a.at) || 0, o.ask || 0) } } }); toast(s === 'yes' ? `${n} খুলে দেওয়া হলো · ${who}` : `${n} বন্ধই থাকবে · ${who}`);
    }
    function draw() {
        const Q = staff.flatMap(pend).sort((p, q) => q.at - p.at), ids = Q.map(q => q.id);
        if (staff.length && (heard === null || ids.join() !== heard.join())) { const fresh = Q.filter(q => !(heard || []).includes(q.id)); heard = ids; x.onAsks(Q.map(q => ({ id: q.id, name: q.u.name, app: q.n, at: q.at })), fresh.map(q => ({ name: q.u.name, app: q.n }))); }
        const b = $('wmAdmin'); if (!b) return; const L = staff.map(u => ({ u, s: about(u) })), n = g => L.filter(l => g.includes(l.s[0])).length, rank = { bad: 0, apk: 1, web: 2, none: 3, ok: 4, ios: 5, off: 6 };
        L.sort((p, q) => rank[p.s[0]] - rank[q.s[0]] || !!live[q.u.uid] - !!live[p.u.uid] || String(p.u.name).localeCompare(q.u.name));
        const dot = $('wmDot'); if (dot) { const k = (A.off ? 0 : n(['bad'])) + Q.length; dot.textContent = k; dot.classList.toggle('hidden', !k); }
        const h = `<div class="wm-sum"><div><b>${n(['ok'])}</b>তৈরি</div><div><b>${n(['apk'])}</b>Allow বাকি</div><div><b>${n(['web', 'none'])}</b>APK লাগবে</div><div class="${n(['bad']) ? 'r' : ''}"><b>${n(['bad'])}</b>সমস্যা</div></div>
        ${Q.length ? `<div class="wm-box ask"><div class="wm-line"><div class="wm-t"><b><i class="fas fa-hand"></i> অ্যাপ খোলার Request (${Q.length})</b><span>খুলে দিলে শুধু তার ফোনে, শিফটের সময়ও চলবে। পরে নামে চেপে আবার বন্ধ করা যায়।</span></div></div>${Q.map(q => { const T = (P[q.u.uid].tries || {}).list || [], c = (T.find(t => t.p === q.p) || {}).c; return `<div class="wm-line"><div class="wm-t"><b>${esc(q.n)}</b><span>${esc(q.u.name)} · ${at(q.at)}${c ? ` · ${c} বার খুলতে গেছে` : ''}</span></div><button class="wm-b no" data-wm="n:${q.u.uid}:${esc(q.p)}">না</button><button class="wm-b yes" data-wm="y:${q.u.uid}:${esc(q.p)}">খুলে দিন</button></div>`; }).join('')}</div>` : ''}
        <div class="wm-box"><div class="wm-line"><div class="wm-t"><b>শিফট মোড</b><span>শিফটে শুধু Call, Messages আর WhatsApp</span></div>${sw('a:off', !A.off)}</div>
        <div class="wm-line"><div class="wm-t"><b>শুধু app থেকে ঢোকা যাবে</b><span>চালু থাকলে Android-এ web থেকে JT Squad খুলবে না, app লাগবে।</span></div>${sw('a:need', !!A.need)}</div>
        <div class="wm-line"><div class="wm-t"><b>Break: Full day</b><span>প্রতি শিফটে মোট কত মিনিট সব অ্যাপ খুলতে পারবে</span></div>${pick('full', dayBrk(A, false))}</div>
        <div class="wm-line"><div class="wm-t"><b>Break: Half day</b><span>কে Half day, সেটা নিচে নামে চেপে ঠিক করুন</span></div>${pick('half', dayBrk(A, true))}</div>
        <div class="wm-line"><div class="wm-t"><b>APK পাঠান</b><span>${APK.replace('https://', '')}</span></div><button class="wm-b" data-wm="a:copy">Link copy</button><button class="wm-b" data-wm="a:wa">WhatsApp</button></div></div>
        ${L.map(({ u, s }) => { const p = P[u.uid] || {}, a = p.apk, w = p.web, c = p.consent, l = live[u.uid], T = p.tries && (p.tries.list || []).length && (l ? p.tries.shift === l.id : true) ? p.tries : null, tot = T ? T.list.reduce((q, k) => q + k.c, 0) : 0, op = openRows.has(u.uid), ok = Object.entries(p.apps || {}).filter(e => e[1] && e[1].s === 'yes'), free = (p.unlockUntil || 0) > Date.now();
            return `<div class="wm-box st"><button class="wm-line hd" data-wm="r:${u.uid}"><div class="tr-av">${esc((u.name || '?').slice(0, 2).toUpperCase())}</div><div class="wm-t"><b>${esc(u.name)}</b><span>${s[3]}</span>${p.exempt ? '' : `<span class="day"><i class="fas fa-mug-hot"></i> ${p.half ? 'Half day' : 'Full day'} · ${brkOf(A, p) ? 'Break ' + brkOf(A, p) + ' মিনিট' : 'Break নেই'}${p.brk != null ? ' (আলাদা)' : ''}</span>`}${p.kot || p.rider ? `<span class="day"><i class="fas fa-table-cells-large"></i> ${[p.kot && 'KOT', p.rider && 'Delivery'].filter(Boolean).join(' আর ')} tab আছে</span>` : ''}${ok.length ? `<span class="day"><i class="fas fa-lock-open"></i> খোলা: ${ok.map(e => esc(e[1].n || e[0])).join(', ')}</span>` : ''}${T ? `<span class="tries"><i class="fas fa-ban"></i> ${l ? 'এই শিফটে' : 'শেষ শিফটে'} ${tot} বার: ${T.list.slice(0, 3).map(k => esc(k.n) + ' ' + k.c).join(', ')}</span>` : ''}</div><em class="${s[1]}">${s[2]}</em></button>
            ${op ? `<div class="wm-more"><dl><dt>APK install</dt><dd>${a ? '✓ ' + at(a.first) + (a.v >= NEWEST ? '' : ' · পুরোনো version, Update লাগবে') : 'না'}</dd><dt>Allow</dt><dd>${c ? (c.s === 'yes' ? '✓ রাজি, ' : '✗ রাজি নয়, ') + at(c.at) : 'না'}</dd><dt>অনুমতি</dt><dd>${p.perm ? [['usage', 'Usage'], ['overlay', 'Overlay'], ['loc', 'Location'], ['battery', 'Battery']].map(k => (p.perm[k[0]] ? '✓ ' : '✗ ') + k[1]).join(' · ') : '—'}</dd><dt>ফোন</dt><dd>${esc((a && a.model) || (w && w.model) || '—')}${a && a.os ? ' · Android ' + esc(a.os) : ''}</dd><dt>Web app</dt><dd>${w ? (w.kind === 'app' ? '✓ install আছে, ' : 'browser-এ, ') + at(w.at) : '—'}</dd>${T ? `<dt>বন্ধ অ্যাপ</dt><dd>${T.list.map(k => esc(k.n) + ' ' + k.c + ' বার (' + at(k.at) + ')').join('<br>')}</dd>` : ''}</dl>
            ${ok.map(([k, o]) => `<div class="wm-line"><div class="wm-t"><b>${esc(o.n || k)}</b><span>শিফটেও খোলা, ${at(o.at)} থেকে</span></div><button class="wm-b no" data-wm="n:${u.uid}:${esc(k)}">আবার বন্ধ</button></div>`).join('')}
            <div class="wm-line"><div class="wm-t"><b>ডিউটি</b></div><div class="wm-seg"><button data-wm="d:${u.uid}:0" class="${p.half ? '' : 'on'}">Full day</button><button data-wm="d:${u.uid}:1" class="${p.half ? 'on' : ''}">Half day</button></div></div>
            <div class="wm-line"><div class="wm-t"><b>এর Break</b><span>আলাদা লাগলে বাছুন। পরের Check In থেকে চলবে</span></div>${pick(u.uid, p.brk != null ? +p.brk : null, dayBrk(A, !!p.half))}</div>
            <div class="wm-line"><div class="wm-t"><b>Google Maps খোলা রাখুন</b><span>ডেলিভারির লোকের জন্য</span></div>${sw('m:' + u.uid, !!p.maps)}</div><div class="wm-line"><div class="wm-t"><b>KOT tab (Nimta)</b><span>এর JT Squad-এর নিচের মেনুতে KOT আসবে, শিফটের সময় চলবে</span></div>${sw('k:' + u.uid, !!p.kot)}</div><div class="wm-line"><div class="wm-t"><b>Delivery tab</b><span>${boys === null ? 'POS-এর লিস্ট পাওয়া যাচ্ছে না, আবার খুলুন' : 'POS-এর Deliveries লিস্টে এ কে, বেছে দিন। Google Maps-ও খুলে যাবে'}</span></div>${rider(u, p)}</div><div class="wm-line"><div class="wm-t"><b>এর জন্য শিফট মোড বাধ্যতামূলক</b><span>বন্ধ করলে Allow ছাড়াই ঢুকতে পারবে, ফোনে কিছু আটকাবে না</span></div>${sw('x:' + u.uid, !p.exempt)}</div>
            ${l && a && p.now && p.now.shift === l.id && p.now.mode !== 'ended' ? `<button class="wm-b full" data-wm="u:${u.uid}">${free ? 'আবার বন্ধ করুন (' + mins(p.unlockUntil - Date.now()) + ' মিনিট বাকি)' : '১৫ মিনিটের জন্য সব খুলে দিন'}</button>` : ''}</div>` : ''}</div>`; }).join('') || '<p class="wm-none">কোনো staff নেই</p>'}`;
        if (b.dataset.h !== h) { b.dataset.h = h; b.innerHTML = h; }
    }
    const min = m => m ? m + ' মিনিট' : 'নেই';
    const pick = (who, v, day) => `<select data-wmbrk="${who}">${day === undefined ? '' : `<option value="" ${v == null ? 'selected' : ''}>ডিফল্ট (${min(day)})</option>`}${[...new Set([0, 5, 10, 15, 20, 30, 45, 60, ...(v ? [v] : [])])].sort((a, b) => a - b).map(m => `<option value="${m}" ${v === m ? 'selected' : ''}>${min(m)}</option>`).join('')}</select>`;
    const sw = (a, v) => `<button class="wm-sw ${v ? 'on' : ''}" role="switch" aria-checked="${v}" data-wm="${a}"><i></i></button>`;
    const set = o => setDoc(doc(db, 'settings', 'workmode'), o, { merge: true }).catch(e => alert(e.message)), one = (u, o) => setDoc(doc(db, 'work_phones', u), Object.assign({ uid: u }, o), { merge: true }).catch(e => alert(e.message));
    async function act(a, b) {
        const [k, v, w] = a.split(':'), p = P[v] || {};
        if (a === 'a:off') { if (A.off || confirm('সবার ফোনে শিফট মোড বন্ধ হবে। বন্ধ করবেন?')) set({ off: !A.off }); } else if (a === 'a:need') set({ need: !A.need });
        else if (a === 'a:copy') { try { await navigator.clipboard.writeText(APK); toast('Link copy হয়েছে'); } catch (e) { prompt('Link', APK); } }
        else if (a === 'a:wa') window.open('https://wa.me/?text=' + encodeURIComponent('*JT Squad app*\n\nসবাই এই app-টা ফোনে install করুন:\n' + APK + '\n\n1. Link খুলে file নামান, তারপর Install চাপুন\n2. একই email আর password দিয়ে login করুন\n3. "আমি রাজি, Allow" চেপে সবগুলো অনুমতি চালু করুন। না দিলে app খুলবে না\n4. পুরোনো JT Squad icon মুছে দিন\n\nশিফটের সময় শুধু Call, Messages আর WhatsApp খোলা থাকবে। শিফট শেষে সব খুলে যাবে।'), '_blank');
        else if (k === 'r') { openRows.has(v) ? openRows.delete(v) : openRows.add(v); draw(); riders(); } else if (k === 'y' || k === 'n') answer(v, w, k === 'y' ? 'yes' : 'no'); else if (k === 'm') one(v, { maps: !p.maps }); else if (k === 'k') one(v, { kot: !p.kot }); else if (k === 'x') one(v, { exempt: !p.exempt }); else if (k === 'd') one(v, { half: w === '1' }); else if (k === 'u') one(v, { unlockUntil: (p.unlockUntil || 0) > Date.now() ? 0 : Date.now() + 15 * 60000 });
    }
    document.addEventListener('change', e => { if (e.target.matches('[data-wmrider]')) { const v = e.target.value; return one(e.target.dataset.wmrider, v ? { rider: v, maps: true } : { rider: null }); } if (!e.target.matches('[data-wmbrk]')) return; const w = e.target.dataset.wmbrk, v = e.target.value; if (w === 'full') set({ brk: +v, brkH: dayBrk(A, true) }); else if (w === 'half') set({ brkH: +v }); else one(w, { brk: v === '' ? null : +v }); });
    setInterval(() => { if ($('wmAdmin')?.offsetParent) draw(); }, 30000);

    function css() {
        const s = document.createElement('style'); s.textContent = `
        .wm-card,.wm-line,.wm-p{display:flex;align-items:center;gap:12px}.wm-card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:12px 14px;box-shadow:var(--shadow-sm)}.wm-ic{width:44px;height:44px;border-radius:14px;display:grid;place-items:center;font-size:17px;flex-shrink:0}
        .wm-t{flex:1;min-width:0;text-align:left}.wm-t>b{display:block;font-size:14.5px;line-height:1.35;color:var(--ink)}.wm-t>span{display:block;font-size:12.5px;line-height:1.45;color:var(--muted)}.wm-card button,.wm-b{background:var(--plum)!important;color:#fff;font-weight:700;font-size:13px;padding:10px 13px;border-radius:12px;white-space:nowrap}
        #memberKot,#memberDelivery{position:fixed;left:0;right:0;bottom:0;z-index:30;background:#0A140A}#memberDelivery{background:#fdf7fa}#memberDelivery .wm-wait{color:var(--ink)}#memberDelivery .wm-wait i{color:var(--melon)}.wm-wait .wm-go{max-width:300px;margin:8px 0}#memberKot iframe,#memberDelivery iframe{width:100%;height:100%;border:0;display:block}.wm-wait{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:0 32px 90px;text-align:center;color:#E8F5E9;font-size:15px}.wm-wait i{font-size:34px;color:#00E676}.wm-wait b{font-size:20px}
        #wmGate{position:fixed;inset:0;z-index:95;background:var(--canvas);overflow-y:auto}.wm-hero{background:radial-gradient(90% 90% at 100% 0,rgba(247,102,58,.5),transparent 60%),linear-gradient(150deg,var(--plum),#5b2160);color:#fff;text-align:center;padding:calc(30px + env(safe-area-inset-top,0px)) 20px 26px;border-radius:0 0 28px 28px}.wm-hero.sm{padding-top:calc(24px + env(safe-area-inset-top,0px));padding-bottom:20px}.wm-hero h2{font-size:25px;font-weight:700}.wm-hero p{opacity:.8;font-size:14px}.wm-big{width:64px;height:64px;margin:0 auto 10px;border-radius:20px;display:grid;place-items:center;font-size:27px;background:rgba(255,255,255,.14)}
        .wm-in{max-width:520px;margin:0 auto;padding:18px 18px calc(28px + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;gap:12px}.wm-lead{font-weight:700;font-size:16px;text-align:center}.wm-three{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.wm-three div{background:#EAF6EC;color:#2E7D39;border-radius:16px;padding:14px 4px;text-align:center;font-weight:700;font-size:13px}.wm-three i{display:block;font-size:21px;margin-bottom:6px}
        .wm-ul{display:flex;flex-direction:column;gap:11px;background:#fff;border:1px solid var(--line);border-radius:18px;padding:16px;font-size:14px;line-height:1.55}.wm-ul li{display:flex;gap:11px}.wm-ul i{color:var(--melon);margin-top:4px;width:18px;text-align:center;flex-shrink:0}.wm-en{font-size:12.5px;line-height:1.5;color:var(--muted)}
        .wm-go{display:block;width:100%;text-align:center;background:linear-gradient(135deg,#46B254,var(--kiwi));color:#fff;font-weight:700;font-size:17px;padding:15px;border-radius:16px}.wm-go:disabled{background:#DCD4DF;color:#8A8296}.wm-must{text-align:center;font-weight:700;font-size:14px;color:var(--melon)}.wm-no{width:100%;padding:11px;font-weight:700;font-size:14px;color:var(--muted)}
        .wm-p{background:#fff;border:1px solid var(--line);border-radius:16px;padding:12px}.wm-p .n{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:#F3ECF8;color:var(--plum-2);flex-shrink:0}.wm-p.ok .n{background:#EAF6EC;color:#2E7D39}.wm-p button,.wm-help button{background:#F3ECF8;color:var(--plum-2);font-weight:700;font-size:13.5px;padding:10px 14px;border-radius:12px}.wm-p button.hot{background:var(--melon);color:#fff}.wm-help{background:#FFF9F0;border:1px solid #F6D9B8;border-radius:16px;padding:13px 14px;font-size:13px;line-height:1.6}.wm-help button{display:block;margin-top:8px;background:#fff}
        #wmGet{position:fixed;inset:0;z-index:96;background:rgba(28,21,40,.6);display:flex;align-items:flex-end;justify-content:center}.wm-sheet{background:#fff;width:100%;max-width:480px;border-radius:26px 26px 0 0;padding:22px 20px calc(18px + env(safe-area-inset-bottom,0px));font-size:14px;line-height:1.6}.wm-sheet h3{font-size:20px;font-weight:700;margin-bottom:6px}.wm-sheet ol{list-style:decimal;padding-left:20px;margin:12px 0 16px;display:grid;gap:6px}
        .wm-sum{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.wm-sum div{background:#fff;border:1px solid var(--line);border-radius:16px;padding:12px 4px;text-align:center;font-size:12px;font-weight:600;color:var(--muted)}.wm-sum b{display:block;font-size:24px;line-height:1.2;color:var(--ink)}.wm-sum .r,.wm-sum .r b{color:var(--melon)}
        .wm-box{background:#fff;border:1px solid var(--line);border-radius:18px;padding:4px 14px;box-shadow:var(--shadow-sm)}.wm-box .wm-line{padding:11px 0;width:100%}.wm-box .wm-line+.wm-line{border-top:1px solid var(--line)}.wm-box select{border:1px solid var(--line);border-radius:10px;padding:8px;font-weight:700;font-size:13px;background:#fff}.wm-sw{width:48px;height:28px;border-radius:99px!important;background:#D9CFDD;position:relative;flex-shrink:0;transition:.2s}.wm-sw i{position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:#fff;transition:.2s}.wm-sw.on{background:var(--kiwi)}.wm-sw.on i{left:23px}
        .wm-box em{font-style:normal;font-size:11.5px;font-weight:700;padding:5px 9px;border-radius:10px;text-align:center;max-width:38%;line-height:1.3}.wm-box em.k{background:#EAF6EC;color:#2E7D39}.wm-box em.y{background:#FFF4DC;color:#96620F}.wm-box em.r{background:#FDECEE;color:#C6283F}.wm-box em.b{background:#E8F0FE;color:#2456B8}.wm-box em.g{background:#F1EDF3;color:#6E6680}.wm-t .day{color:var(--plum-2);font-weight:600}.wm-seg{display:flex;background:#F1EDF3;border-radius:12px;padding:3px}.wm-seg button{padding:8px 12px;border-radius:10px;font-weight:700;font-size:13px;color:var(--muted);white-space:nowrap}.wm-seg button.on{background:var(--plum);color:#fff}.wm-t .tries{color:#C6283F;font-weight:600}
        .wm-more{border-top:1px solid var(--line);padding:10px 0 12px}.wm-more dl{display:grid;grid-template-columns:88px 1fr;gap:6px 10px;font-size:13px;line-height:1.5;margin-bottom:6px}.wm-more dt{color:var(--muted)}.wm-more dd{font-weight:600}.wm-card+.wm-card{margin-top:10px}.wm-box.ask{border:2px solid var(--melon)}.wm-box.ask i{color:var(--melon)}.wm-b.yes{background:#2E7D39!important}.wm-b.no{background:#F3ECF8!important;color:var(--plum-2)}.wm-b.full{width:100%;margin-top:8px;padding:12px}.wm-none{text-align:center;color:var(--muted);padding:20px}`;
        document.head.appendChild(s);
    }
    return { member, shiftIs, stops, gpsOff, tabs, admin, leave };
}
