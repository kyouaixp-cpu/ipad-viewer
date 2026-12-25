// 3つの画面（入口・業務量・診療科別）で共通の、Dropbox のログインとデータの読み込み。
// 秘密の鍵は使わない（PKCE）。APP_KEY は公開してよい番号。
// ログイン情報は sessionStorage だけに置く（アプリを閉じると消える。同じ画面の中では1回のログインで全部見られる）
const APP_KEY = 'wffc47pgsx30tx9';
const TOKEN = 'ipad_viewer_token', PKCE = 'ipad_viewer_pkce', HOME_MSG = 'ipad_viewer_msg';
// 表示の確認用。自分のパソコンで ?demo=1 を付けると、Dropbox を使わず隣の架空データを読む（公開先では働かない）
const DEMO = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('demo');
const DEMO_FILES = {'records_latest.json': 'sample_records_v2.json', 'dept_latest.json.gz': 'sample_dept_v1.json.gz'};
const REDIRECT = location.origin + location.pathname.replace(/[^/]*$/, '');

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomText = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const pageLink = page => page + (DEMO ? '?demo=1' : '');
const loggedIn = () => DEMO || !!sessionStorage.getItem(TOKEN);
const logout = () => sessionStorage.removeItem(TOKEN);
const errorText = e => e instanceof TypeError ? '通信できませんでした。接続を確かめてください' : e.message;

function goHome(msg) {
  if (msg) sessionStorage.setItem(HOME_MSG, msg);
  location.replace(pageLink('./'));
}

async function login() {
  const verifier = randomText(), state = randomText();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(PKCE, JSON.stringify({verifier, state}));
  location.assign('https://www.dropbox.com/oauth2/authorize?' + new URLSearchParams({
    client_id: APP_KEY, response_type: 'code', redirect_uri: REDIRECT, state,
    code_challenge: b64url(new Uint8Array(hash)), code_challenge_method: 'S256',
    token_access_type: 'online', scope: 'files.content.read',
  }));
}

// Dropbox から入口の画面へ戻ってきたときの続き。戻りでなければ何もしない
async function finishLogin() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  const saved = JSON.parse(sessionStorage.getItem(PKCE) || 'null');
  sessionStorage.removeItem(PKCE);
  history.replaceState(null, '', location.pathname);
  if (!saved || saved.state !== q.get('state')) throw new Error('ログインの続きを確認できませんでした。もう一度ログインしてください');
  if (q.has('error')) throw new Error('ログインが取り消されました');
  const res = await fetch('https://api.dropboxapi.com/oauth2/token', {method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', code: q.get('code'), client_id: APP_KEY, redirect_uri: REDIRECT, code_verifier: saved.verifier,
  })});
  if (!res.ok) throw new Error('ログインに失敗しました（' + res.status + '）');
  sessionStorage.setItem(TOKEN, (await res.json()).access_token);
}

// 専用フォルダのファイルを読んで JSON を返す。名前が .gz なら元に戻してから読む。
// ログインの期限切れのときは、エラーに expired を付ける
async function download(name) {
  let res;
  if (DEMO) res = await fetch(DEMO_FILES[name], {cache: 'no-store'});
  else res = await fetch('https://content.dropboxapi.com/2/files/download', {method: 'POST', headers: {
    'Authorization': 'Bearer ' + sessionStorage.getItem(TOKEN), 'Dropbox-API-Arg': JSON.stringify({path: '/' + name}),
  }});
  if (res.status === 401) {
    logout();
    throw Object.assign(new Error('ログインの期限が切れました。もう一度ログインしてください'), {expired: true});
  }
  if (res.status === 409) throw new Error('Dropbox の専用フォルダに ' + name + ' が見つかりません');
  if (!res.ok) throw new Error('データを読めませんでした（' + res.status + '）');
  if (!name.endsWith('.gz')) return res.json();
  if (typeof DecompressionStream === 'undefined') throw new Error('この iPad では診療科別のデータを開けません。iPadOS を 16.4 以降に更新してください');
  return new Response((await res.blob()).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

// 業務量のデータの形を確かめる
function checkRecords(data) {
  const list = data && data.records;
  const ok = data && Number.isInteger(data.lowStaffUnder) && Array.isArray(list) && list.length && list.every(r => r && Number.isInteger(r.year) && Number.isInteger(r.month)
    && Object.values(r).every(v => v === null || typeof v === 'number' || typeof v === 'boolean'));
  if (!ok) throw new Error('データの形が想定と違います');
  return data;
}

document.querySelectorAll('a[data-page]').forEach(a => { a.href = pageLink(a.dataset.page); });
