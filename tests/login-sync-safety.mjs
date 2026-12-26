// Test bảo mật & đồng bộ nền khi đăng nhập nhanh:
// 1. loginWithUsernameFast: ưu tiên email đã lưu trên máy, lỗi thì fallback username-auth
// 2. verifyAdminRoleInBackground: thu hồi quyền chủ khi server trả false, giữ nguyên khi lỗi mạng, bỏ qua nếu đã đổi tài khoản
// 3. pushCloudWorkspace / scheduleCloudSave: bị chặn khi đang tải nền (cloudPulling / cloudInitialPullPending)
// 4. pullCloudWorkspace: đổi tài khoản giữa chừng thì bỏ qua kết quả cũ, không lẫn dữ liệu

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('public/index.html', 'utf8');

function extractSlice(startMarker, endMarker) {
  const s = html.indexOf(startMarker);
  assert.notEqual(s, -1, `Không tìm thấy startMarker: ${startMarker}`);
  const e = html.indexOf(endMarker, s);
  assert.notEqual(e, -1, `Không tìm thấy endMarker: ${endMarker}`);
  return html.slice(s, e);
}

const helpersCode = [
  extractSlice("const ADMIN_ROLE_CACHE_KEY='gpa-admin-role-v1';", "async function connectOwnerCloud("),
  extractSlice("let cloudSyncEpoch=0,cloudInitialPullPending=false;", "function applyUserBranding()"),
].join('\n');

function createHarness() {
  const store = new Map();
  const calls = [];
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };

  let emailMap = {};
  let tokenHandler = async () => { throw new Error('unexpected token call'); };
  let usernameAuthHandler = async () => { throw new Error('unexpected username-auth call'); };
  let isAdminHandler = async () => null;
  let fetchHandler = async () => ({ ok: true, status: 200, json: async () => [] });

  const ctx = vm.createContext({
    localStorage,
    AUTH_SESSION_KEY: 'gpa-auth-session',
    OWNER_USER: 'bigboss',
    D: [{ n: 'Original', c: 3, d: '8.0' }],
    hadSavedLocal: false,
    activeTab: 'calc',
    suppressSaveToast: false,
    cloudPulling: false,
    cloudSaveTimer: null,
    cloudSyncState: 'idle',
    currentSession: null,
    navigator: { onLine: true },
    console: { error: () => {} },
    getCloudCfg: () => ({ url: 'https://example.supabase.co', anonKey: 'anon' }),
    isCloudSession: () => !!(ctx.currentSession && ctx.currentSession.cloud && ctx.currentSession.cloud.accessToken),
    ensureCloudToken: async () => ctx.currentSession?.cloud?.accessToken || null,
    getStorageScope: () => ({ store: localStorage, dataKey: 'data:' + (ctx.currentSession?.username || 'none') }),
    buildUiStatePayload: () => ({}),
    applyUiStateObject: () => {},
    saveUiState: () => {},
    syncAllDropdownLabels: () => {},
    syncCurFilterUI: () => {},
    applyUserBranding: () => {},
    setActiveTab: () => {},
    draw: () => {},
    renderTuition: () => {},
    showSaveToast: () => {},
    updateCloudBadgeUI: () => {},
    persistSession: s => { ctx.currentSession = s; localStorage.setItem('gpa-auth-session', JSON.stringify(s)); },
    loadEmailMap: () => ({ ...emailMap }),
    rememberUserEmail: (u, em) => { emailMap[String(u).toLowerCase()] = String(em).toLowerCase(); },
    cloudAuthReq: async (path, body) => { calls.push(['cloudAuthReq', path, body]); return tokenHandler(path, body); },
    callUsernameAuth: async body => { calls.push(['callUsernameAuth', body]); return usernameAuthHandler(body); },
    checkServerIsAdmin: async tok => { calls.push(['checkServerIsAdmin', tok]); return isAdminHandler(tok); },
    fetch: async (url, opts) => { calls.push(['fetch', opts?.method || 'GET', url]); return fetchHandler(url, opts); },
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(helpersCode, ctx);

  return {
    ctx,
    store,
    calls,
    setEmailMap: m => { emailMap = { ...m }; },
    getEmailMap: () => ({ ...emailMap }),
    setTokenHandler: fn => { tokenHandler = fn; },
    setUsernameAuthHandler: fn => { usernameAuthHandler = fn; },
    setIsAdminHandler: fn => { isAdminHandler = fn; },
    setFetchHandler: fn => { fetchHandler = fn; },
    eval: code => vm.runInContext(code, ctx),
  };
}

// 1. loginWithUsernameFast: dùng email đã lưu nếu đúng, không gọi username-auth
{
  const h = createHarness();
  h.setEmailMap({ sv1: 'sv1@example.com' });
  h.setTokenHandler(async () => ({ access_token: 't1', user: { id: 'u1', email: 'sv1@example.com' } }));
  const res = await h.ctx.loginWithUsernameFast('sv1', 'pw');
  assert.equal(res.access_token, 't1');
  assert.deepEqual(h.calls.map(c => c[0]), ['cloudAuthReq']);
}

// 2. loginWithUsernameFast: email đã lưu bị lỗi -> fallback sang username-auth và cập nhật email mới
{
  const h = createHarness();
  h.setEmailMap({ sv1: 'old@example.com' });
  h.setTokenHandler(async () => { throw new Error('Invalid login'); });
  h.setUsernameAuthHandler(async () => ({ access_token: 't2', user: { id: 'u1', email: 'new@example.com' } }));
  const res = await h.ctx.loginWithUsernameFast('sv1', 'pw');
  assert.equal(res.access_token, 't2');
  assert.deepEqual(h.calls.map(c => c[0]), ['cloudAuthReq', 'callUsernameAuth']);
  assert.equal(h.getEmailMap().sv1, 'new@example.com');
}

// 3. verifyAdminRoleInBackground: server trả false => gỡ quyền chủ nhưng giữ nguyên dữ liệu môn
{
  const h = createHarness();
  h.ctx.currentSession = { role: 'owner', username: 'bigboss', displayName: 'BigBoss', cloud: { userId: 'u-admin', accessToken: 'tok' } };
  h.ctx.setCachedAdminRole('u-admin', true);
  h.setIsAdminHandler(async () => false);
  await h.ctx.verifyAdminRoleInBackground('u-admin', 'tok');
  assert.equal(h.ctx.currentSession.role, 'user');
  assert.notEqual(h.ctx.currentSession.username, 'bigboss');
  assert.equal(h.ctx.getCachedAdminRole('u-admin'), false);
  assert.equal(h.ctx.D[0].n, 'Original');
}

// 4. verifyAdminRoleInBackground: lỗi mạng (null) => không gỡ quyền, không đổi cache
{
  const h = createHarness();
  h.ctx.currentSession = { role: 'owner', username: 'bigboss', displayName: 'BigBoss', cloud: { userId: 'u-admin', accessToken: 'tok' } };
  h.ctx.setCachedAdminRole('u-admin', true);
  h.setIsAdminHandler(async () => null);
  await h.ctx.verifyAdminRoleInBackground('u-admin', 'tok');
  assert.equal(h.ctx.currentSession.role, 'owner');
  assert.equal(h.ctx.getCachedAdminRole('u-admin'), true);
}

// 5. pushCloudWorkspace bị chặn khi cloudInitialPullPending = true (không đẩy dữ liệu trống/cũ đè lên cloud)
{
  const h = createHarness();
  h.ctx.currentSession = { role: 'owner', username: 'bigboss', displayName: 'BigBoss', cloud: { userId: 'u-owner', accessToken: 'tok' } };
  h.eval('cloudInitialPullPending = true;');
  const pushed = await h.ctx.pushCloudWorkspace();
  assert.equal(pushed, false);
  assert.equal(h.calls.filter(c => c[0] === 'fetch').length, 0);
}

// 6. pullCloudWorkspace: đổi từ tài khoản A sang B giữa chừng => bỏ qua response của A, không lẫn dữ liệu
{
  const h = createHarness();
  h.ctx.currentSession = { role: 'user', username: 'accA', displayName: 'A', cloud: { userId: 'id-A', accessToken: 'tokA' } };
  let releaseA;
  h.setFetchHandler(() => new Promise(resolve => { releaseA = resolve; }));
  const pullA = h.ctx.pullCloudWorkspace({ silent: true, isInitial: true });

  // Chờ request của A được gửi đi
  await new Promise(r => setTimeout(r, 10));

  // Chuyển sang tài khoản B (tăng cloudSyncEpoch như enterWorkspace)
  h.eval('cloudSyncEpoch++; cloudPulling = false; cloudInitialPullPending = true;');
  h.ctx.currentSession = { role: 'user', username: 'accB', displayName: 'B', cloud: { userId: 'id-B', accessToken: 'tokB' } };
  h.ctx.D.splice(0, h.ctx.D.length, { n: 'CourseB', c: 4, d: '9.0' });

  // Response của A mới trả về muộn
  releaseA({
    ok: true,
    status: 200,
    json: async () => [{
      username: 'accA',
      display_name: 'Account A',
      courses_json: [{ n: 'CourseA_LEAKED', c: 2, d: '5.0' }],
      ui_state_json: {},
      updated_at: '2026-12-26T01:00:00Z',
    }],
  });
  const ok = await pullA;
  assert.equal(ok, false);
  assert.equal(h.ctx.D[0].n, 'CourseB');
  assert.equal(h.ctx.currentSession.username, 'accB');
  assert.equal(h.store.get('gpa-cloud-ts:accA'), undefined);
  assert.equal(h.store.get('gpa-cloud-ts:accB'), undefined);
}

console.log('OK: tất cả test login-sync-safety đều pass.');
