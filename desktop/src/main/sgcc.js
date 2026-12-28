'use strict';

/**
 * 网上国网（95598 网页通道）真实余额。
 *
 * 为什么需要它：本地网关（sgcc_electricity_new）对后付费户号给的是「上月应交电费」，
 * 不是账户余额，卡片上的电费因此显示错误。这里用网页通道直接问国网要 [账户余额]。
 *
 * 协议与 state_grid 网页通道一致：
 *   握手 c02/f02（拿 keyCode/publicKey）→ 登录 c44/f06（先空手拿 RK1003，再补滑块答案）
 *   → 授权 oauth/authorize（明文 form）→ getWebToken（换 30 分钟的 bearer）
 *   → c9/f02（户号档案，含 orgNo）→ c05/f01（余额）。
 * 信封 = SM4-CBC(base64) + SM3 校验尾巴 + SM2 包 keyCode；请求头 Authorization/t 各取令牌前一半。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sm2, sm3, sm4 } = require('sm-crypto');

const BASE = 'https://www.95598.cn/api';
const KEY_API = '/oauth2/outer/c02/f02';
const LOGIN_API = '/osg-web0004/open/c44/f06';
const AUTHORIZE_API = '/oauth2/oauth/authorize';
const WEB_TOKEN_API = '/oauth2/outer/getWebToken';
const ACCOUNT_API = '/osg-open-uc0001/member/c9/f02';
const BALANCE_API = '/osg-open-bc0001/member/c05/f01';
const AUTH_APIS = [ACCOUNT_API, BALANCE_API, '/osg-web0004/member/c24/f01'];

const APP_KEY = '0329843199564c55809c77959792b558';
const APP_SECRET = '4c1974786ee54d3bb4fb82c1ec5cd1a8';
const SERVER_PUBLIC_KEY =
  '04461932EDC916BFEF2EA324056296214E8281FDF9F962C82E28D59C7B98BB5ED' +
  '479801B8AB8F86E933B73A136A431D40E0FF769A7209E63E67C8B9326F277A058';
const JSON_TYPE = 'application/json;charset=UTF-8';
const UA = 'ZhaBaoDesk/1.0 (Windows)';

const SESSION_TTL_MS = 86400000; // 登录令牌兜底 15 天，剩不足 1 天就重登
const BEARER_SAFETY_MS = 300000; // bearer 寿命 30 分钟，提前 5 分钟换
const COOLDOWN_MS = 1800000; // 普通失败 30 分钟起锁，逐次翻倍
const COOLDOWN_MAX_MS = 12 * 3600000;
const BALANCE_TTL_MS = 2 * 3600000; // 余额两小时一刷就够
const REQUEST_TIMEOUT_MS = 12000; // 单个国网请求的最长等待时间

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gap() {
  return sleep(300 + Math.floor(Math.random() * 200));
}

function keyBuf(key) {
  return Buffer.from(String(key || ''), 'utf8').slice(0, 16);
}

function ivArr(key) {
  const buf = Buffer.from(String(key || ''), 'utf8');
  return Array.from(Buffer.concat([buf.slice(0, 8), buf.slice(buf.length - 8)]));
}

function sm4Encrypt(text, key) {
  const out = sm4.encrypt(text, Array.from(keyBuf(key)), {
    mode: 'cbc',
    iv: ivArr(key),
    padding: 'pkcs#7',
    output: 'array'
  });
  return Buffer.from(out).toString('base64');
}

function sm4Decrypt(b64, key) {
  const raw = Buffer.from(String(b64), 'base64');
  const out = sm4.decrypt(Array.from(raw), Array.from(keyBuf(key)), {
    mode: 'cbc',
    iv: ivArr(key),
    padding: 'pkcs#7',
    output: 'array'
  });
  return Buffer.from(out).toString('utf8');
}

function sm2WrapKey(keyCode, publicKey) {
  const hexText = Buffer.from(String(keyCode), 'utf8').toString('hex');
  return '04' + sm2.doEncrypt(hexText, publicKey, 1);
}

function compact(obj) {
  return JSON.stringify(obj);
}

function payloadOf(plain) {
  if (!plain || typeof plain !== 'object') return {};
  const data = plain.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return data.bizrt && typeof data.bizrt === 'object' ? data.bizrt : data;
  }
  return plain;
}

function srvrtOf(plain) {
  const data = plain && plain.data;
  const srv = data && data.srvrt;
  return srv && typeof srv === 'object' ? srv : {};
}

function decryptResp(plain, key) {
  if (!plain || typeof plain !== 'object') return {};
  let blob = plain.encryptData;
  if (!blob && typeof plain.data === 'string') blob = plain.data;
  if (blob && key) {
    try {
      const inner = JSON.parse(sm4Decrypt(String(blob), key));
      if (inner && typeof inner === 'object') return inner;
    } catch (err) {
      /* 解不开时按明文判码，由调用方看 code */
    }
  }
  return plain;
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function endOfDayMs() {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

class SgccClient {
  constructor(opts) {
    const options = opts || {};
    this.dir = options.dir;
    this.file = path.join(this.dir, 'sgcc-session.json');
    this.log = options.log || ((...args) => console.log('[sgcc]', ...args));
    this.jar = new Map();
    this.session = this.loadSession();
    this.busy = false;
    this.status = {
      ok: false,
      balance: null,
      at: 0,
      error: '',
      message: '',
      cooldownUntil: 0,
      account: this.session.account || '',
      consTail: '',
      source: '网上国网'
    };
    if (this.session.balance) {
      this.status.balance = this.session.balance.balance;
      this.status.at = this.session.balance.at;
      this.status.ok = true;
      this.status.consTail = this.session.balance.consTail || '';
    }
  }

  loadSession() {
    try {
      if (!fs.existsSync(this.file)) return {};
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return raw && typeof raw === 'object' ? raw : {};
    } catch (err) {
      return {};
    }
  }

  saveSession() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.session, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.log('会话保存失败', err.message);
    }
  }

  /* ------------------------------------------------------------ 网络 */

  async post(url, body, headers) {
    const h = Object.assign({ 'User-Agent': UA }, headers || {});
    if (this.jar.size) {
      h.Cookie = Array.from(this.jar, ([k, v]) => `${k}=${v}`).join('; ');
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: h,
      body: typeof body === 'string' ? body : compact(body),
      // 必须带超时：否则连接挂住会让 busy 永远为 true，电费通道再也不刷新
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    try {
      const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const line of set) {
        const kv = String(line).split(';')[0];
        const i = kv.indexOf('=');
        if (i > 0) this.jar.set(kv.slice(0, i), kv.slice(i + 1));
      }
    } catch (err) {
      /* 忽略 cookie 解析失败 */
    }
    const text = await res.text();
    if (!text.startsWith('{')) throw new Error(`网关返回非 JSON（HTTP ${res.status}）`);
    return JSON.parse(text);
  }

  headers(api, ts, withKey) {
    const h = {
      Accept: JSON_TYPE,
      'Content-Type': JSON_TYPE,
      version: '1.0',
      source: '0901',
      timestamp: String(ts),
      wsgwType: 'web',
      appKey: APP_KEY
    };
    if (withKey !== false) h.keyCode = this.session.keyCode || '';
    if (AUTH_APIS.includes(api) && this.session.accessToken) {
      const at = String(this.session.accessToken);
      const tk = String(this.session.token || '');
      h.Authorization = 'Bearer ' + at.slice(0, Math.floor(at.length / 2));
      h.t = tk.slice(0, Math.floor(tk.length / 2));
    }
    return h;
  }

  envelope(payload, ts, wrap) {
    const at = String(this.session.accessToken || '');
    const tk = String(this.session.token || '');
    const inner =
      wrap === false
        ? payload
        : {
            _access_token: at ? at.slice(Math.floor(at.length / 2)) : '',
            _t: tk ? tk.slice(Math.floor(tk.length / 2)) : '',
            _data: payload,
            _s: ts
          };
    const cipher = sm4Encrypt(compact(inner), this.session.keyCode);
    return {
      data: cipher + sm3(cipher + String(ts)),
      skey: sm2WrapKey(this.session.keyCode, this.session.publicKey || SERVER_PUBLIC_KEY),
      timestamp: String(ts)
    };
  }

  async apiPost(api, payload, ts, wrap) {
    await gap();
    const stamp = ts || Date.now();
    const plain = await this.post(
      BASE + api,
      this.envelope(payload, stamp, wrap),
      this.headers(api, stamp)
    );
    return decryptResp(plain, this.session.keyCode);
  }

  /* ------------------------------------------------------------ 会话 */

  async handshake() {
    const localKey = crypto.randomBytes(32).toString('hex');
    const ts = Date.now();
    const cipher = sm4Encrypt(compact({ client_id: APP_KEY, client_secret: APP_SECRET }), localKey);
    const body = {
      data: cipher + sm3(cipher + String(ts)),
      skey: sm2WrapKey(localKey, SERVER_PUBLIC_KEY),
      client_id: APP_KEY,
      timestamp: String(ts)
    };
    const headers = {
      Accept: JSON_TYPE,
      'Content-Type': JSON_TYPE,
      version: '1.0',
      source: '0901',
      timestamp: String(ts),
      wsgwType: 'web',
      appKey: APP_KEY,
      'User-Agent': UA
    };
    await gap();
    const plain = await this.post(BASE + KEY_API, body, headers);
    const biz = payloadOf(decryptResp(plain, localKey));
    this.session.keyCode = String(biz.keyCode || '');
    this.session.publicKey = String(biz.publicKey || SERVER_PUBLIC_KEY);
    if (!this.session.keyCode) {
      this.session.lastError = this.classify(plain);
      return false;
    }
    return true;
  }

  classify(plain) {
    const code = String((plain && plain.code) || '');
    const srv = srvrtOf(plain);
    const text = String(srv.resultMessage || (plain && plain.message) || '');
    const resultCode = String(srv.resultCode || '');
    if (code === '11401' || code === 'RK001' || text.includes('RK001')) return 'rate_limited';
    if (code === 'RK007' || code === 'RK008' || code === 'RK1003') return 'captcha_required';
    if (text.includes('验证码')) return 'invalid_code';
    if (resultCode === '0100' || resultCode === '0101' || text.includes('密码') || text.includes('账号')) {
      return 'invalid_auth';
    }
    if (!plain || !Object.keys(plain).length) return 'cannot_connect';
    return 'unknown';
  }

  async login(account, digest) {
    if (!(await this.handshake())) return false;
    const ts = Date.now();
    const body = (answer) => {
      const out = {
        params: {
          uscInfo: { devciceIp: '', tenant: 'state_grid', member: '0902', devciceId: '' },
          quInfo: {
            optSys: 'android',
            pushId: '000000',
            addressProvince: '110100',
            password: String(digest || '').toUpperCase(),
            addressRegion: '110101',
            account,
            addressCity: '330100'
          }
        }
      };
      if (answer) {
        out.complexSliderRet = 0;
        out.complexSliderType = 'clickImg';
      }
      return out;
    };
    let plain = await this.apiPost(LOGIN_API, body(false), ts, true);
    const code = String(plain.code || '');
    let biz = payloadOf(plain);
    if (!biz.token) {
      if (!['RK1003', 'RK007', 'RK008'].includes(code)) {
        this.session.lastError = this.classify(plain);
        this.log('登录未通过', code, this.session.lastError);
        return false;
      }
      plain = await this.apiPost(LOGIN_API, body(true), ts + 1, true);
      biz = payloadOf(plain);
    }
    if (!biz.token) {
      this.session.lastError = this.classify(plain);
      this.log('登录未完成', String(plain.code || ''), this.session.lastError);
      return false;
    }
    this.session.token = String(biz.token);
    this.session.userInfo = Array.isArray(biz.userInfo) ? biz.userInfo[0] || {} : biz.userInfo || {};
    this.session.expiresAt = Date.now() + 15 * 86400000;
    this.session.account = account;
    this.status.account = account;
    this.session.lastError = '';
    this.session.cooldownUntil = 0;
    this.session.failStreak = 0;
    this.session.lockedUntil = 0;
    this.log('登录成功：令牌', this.session.token.length, '字符');
    return true;
  }

  async ensureBearer() {
    const s = this.session;
    if (s.accessToken && Date.now() < Number(s.bearerDeadline || 0)) return true;
    const ts = Date.now();
    const form = new URLSearchParams({
      client_id: APP_KEY,
      response_type: 'code',
      redirect_url: '/test',
      timestamp: String(ts),
      rsi: s.token
    }).toString();
    const headers = this.headers(AUTHORIZE_API, ts, false);
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    await gap();
    const plain = await this.post(BASE + AUTHORIZE_API, form, headers);
    const biz = payloadOf(decryptResp(plain, s.token));
    const redirect = String(biz.redirect_url || '');
    const at = redirect.indexOf('code=');
    if (at < 0) {
      s.lastError = this.classify(plain);
      this.log('授权失败', plain.code, s.lastError);
      return false;
    }
    const code = redirect.slice(at + 5, at + 37);
    const ts2 = Date.now();
    const tok = await this.apiPost(
      WEB_TOKEN_API,
      {
        grant_type: 'authorization_code',
        sign: sm3(APP_KEY + String(ts2)),
        client_secret: APP_SECRET,
        state: '464606a4-184c-4beb-b442-2ab7761d0796',
        key_code: s.keyCode,
        client_id: APP_KEY,
        timestamp: ts2,
        code
      },
      ts2,
      false
    );
    const tokenBiz = payloadOf(tok);
    s.accessToken = String(tokenBiz.access_token || '');
    const life = Math.max(60, toNumber(tokenBiz.expiresIn) || 1800);
    s.bearerDeadline = Date.now() + (life - 300) * 1000;
    if (!s.accessToken) {
      s.lastError = 'unknown';
      this.log('换 bearer 失败', String(tok.code || ''));
      return false;
    }
    return true;
  }

  inCooldown() {
    const until = Number(this.session.cooldownUntil || 0);
    return until > 0 && Date.now() < until;
  }

  locked() {
    const until = Number(this.session.lockedUntil || 0);
    return until > 0 && Date.now() < until;
  }

  setLock() {
    const streak = Math.min(8, Number(this.session.failStreak || 0) + 1);
    this.session.failStreak = streak;
    const hold = Math.min(COOLDOWN_MS << (streak - 1), COOLDOWN_MAX_MS);
    this.session.lockedUntil = Date.now() + hold;
    this.log(`连续第 ${streak} 次失败，${Math.round(hold / 60000)} 分钟内不再请求国网`);
  }

  /* ------------------------------------------------------------ 业务 */

  async ensureSession(account, digest) {
    const s = this.session;
    if (this.inCooldown()) {
      this.status.error = 'rate_limited';
      this.status.message = '国网今日登录次数已用尽（11401 限流），明日自动恢复';
      this.status.cooldownUntil = Number(s.cooldownUntil);
      return false;
    }
    if (s.token && Number(s.expiresAt || 0) > Date.now() + SESSION_TTL_MS) {
      if (await this.ensureBearer()) return true;
      this.log('续 bearer 失败，本轮重登一次');
    }
    if (!account || !digest) {
      this.status.error = 'not_configured';
      this.status.message = '未配置网上国网账号或密码';
      return false;
    }
    if (!(await this.login(account, digest))) {
      const err = s.lastError || 'unknown';
      if (err === 'rate_limited') {
        s.cooldownUntil = endOfDayMs();
        this.status.error = 'rate_limited';
        this.status.message = '国网登录被限流（11401），今日不再尝试，明日自动恢复';
        this.status.cooldownUntil = s.cooldownUntil;
      } else {
        this.status.error = err;
        this.status.message =
          err === 'invalid_auth'
            ? '账号或密码不正确'
            : err === 'captcha_required'
              ? '国网要求人工验证，稍后自动重试'
              : '无法连接国网或登录失败';
        this.setLock();
      }
      this.saveSession();
      return false;
    }
    this.saveSession();
    return this.ensureBearer();
  }

  async queryAccounts(force) {
    const s = this.session;
    if (!force && Array.isArray(s.accounts) && s.accounts.length) return s.accounts;
    const payload = {
      serviceCode: '01010049',
      source: '0902',
      target: '-1',
      uscInfo: { member: '0902', devciceIp: '', devciceId: '', tenant: 'state_grid' },
      quInfo: { userId: (s.userInfo && s.userInfo.userId) || '' },
      token: s.token
    };
    const plain = await this.apiPost(ACCOUNT_API, payload, Date.now(), true);
    const biz = payloadOf(plain);
    let list = biz.powerUserList || biz.list || [];
    if (!Array.isArray(list) || !list.length) {
      const info = s.userInfo || {};
      list = Array.isArray(info.powerUserList) ? info.powerUserList : [];
      if (!list.length) {
        this.status.error = 'no_account';
        this.status.message =
          '户号档案为空：' + String(srvrtOf(plain).resultMessage || plain.message || plain.code || '');
        return [];
      }
    }
    s.accounts = list;
    this.saveSession();
    return list;
  }

  pickAccount(list, consTail) {
    const tail = String(consTail || '').trim();
    const matches = (item) => {
      if (!tail) return true;
      return ['consNo', 'consNoSrc', 'consNo_dst', 'powerUserNo', 'consName_dst'].some((k) =>
        String(item[k] || '').includes(tail)
      );
    };
    return list.find(matches) || list[0] || null;
  }

  async fetchBalance(account, digest, consTail) {
    if (!(await this.ensureSession(account, digest))) return null;
    if (!(await this.ensureBearer())) {
      if (!(await this.ensureSession(account, digest))) return null;
      if (!(await this.ensureBearer())) {
        this.setLock();
        return null;
      }
    }
    const user = this.session.userInfo || {};
    let acc = this.pickAccount(await this.queryAccounts(false), consTail);
    if (!acc || !acc.orgNo) {
      acc = this.pickAccount(await this.queryAccounts(true), consTail);
    }
    if (!acc) {
      this.status.error = 'no_account';
      this.status.message = '没有找到可用户号';
      return null;
    }
    const consNo = String(acc.consNo || acc.powerUserNo || acc.consNoSrc || '');
    const consNoSrc = String(acc.consNoSrc || acc.consNo_dst || acc.consNo || '');
    const proNo = String(acc.proNo || acc.provinceId || user.addressProvince || '');
    const orgNo = String(acc.orgNo || '');
    const elecType = String(acc.constType || acc.elecTypeCode || '01');
    if (!orgNo) {
      this.status.error = 'no_org';
      this.status.message = '户号档案缺少供电单位编号（orgNo），暂时无法查询余额';
      return null;
    }
    const payload = {
      serviceCode: '0101143',
      source: 'SGAPP',
      target: proNo,
      data: {
        srvCode: '',
        serialNo: '',
        channelCode: '0902',
        funcCode: 'WEBA1007200',
        acctId: String(user.userId || ''),
        userName: String(user.loginAccount || user.nickname || ''),
        promotType: '1',
        promotCode: '1',
        userAccountId: String(user.userId || ''),
        list: [{ consNoSrc, proCode: proNo, sceneType: elecType, consNo, orgNo }]
      }
    };
    const plain = await this.apiPost(BALANCE_API, payload, Date.now(), true);
    const biz = payloadOf(plain);
    const list = biz.list || biz.balanceList || [];
    const row = Array.isArray(list) && list.length ? list[0] : null;
    if (!row) {
      const text = String(srvrtOf(plain).resultMessage || plain.message || plain.code || '');
      if (/登录状态已失效/.test(text) || ['-200', '-201'].includes(String(plain.code || ''))) {
        this.session.token = '';
        this.session.accessToken = '';
        this.saveSession();
        this.status.error = 'session_dead';
        this.status.message = '登录状态已失效，稍后自动重登';
      } else {
        this.status.error = 'balance_failed';
        this.status.message = '余额查询失败：' + (text || '国网未返回数据');
      }
      this.setLock();
      return null;
    }

    const accountBalance = toNumber(row.accountBalance);
    const sumMoney = toNumber(row.sumMoney);
    const prepayBal = toNumber(row.prepayBal);
    const estiAmt = toNumber(row.estiAmt);
    const consType = String(row.consType == null ? '' : row.consType);
    const errmsg = String(row.errmsg == null ? '' : row.errmsg);
    let balance;
    if (consType === '1') {
      balance = sumMoney || prepayBal;
    } else if (consType === '0' && errmsg === '1') {
      balance = accountBalance;
    } else if (consType === '0') {
      balance = -Math.abs(sumMoney || estiAmt);
    } else {
      balance = accountBalance || sumMoney;
    }
    if (!Number.isFinite(balance)) balance = accountBalance || sumMoney;

    const out = {
      balance: Math.round(balance * 100) / 100,
      accountBalance,
      sumMoney,
      estiAmt,
      consType,
      errmsg,
      // 接口里的户号是加密串（形如 99:xxx:001），只有明文户号才截尾号，否则用配置的尾号
      consTail: /^\d{6,}$/.test(consNo) ? consNo.slice(-4) : String(consTail || '').trim(),
      at: Date.now()
    };
    this.session.balance = out;
    this.session.failStreak = 0;
    this.session.lockedUntil = 0;
    this.session.lastError = '';
    this.saveSession();
    this.status = Object.assign(this.status, {
      ok: true,
      balance: out.balance,
      at: out.at,
      error: '',
      message: '',
      consTail: out.consTail,
      cooldownUntil: 0
    });
    this.log('余额已获取', out.balance, '元（户号尾号', out.consTail, '）');
    return out;
  }

  cachedBalance() {
    const cached = this.session.balance;
    if (!cached) return null;
    return Number(cached.at || 0) > Date.now() - BALANCE_TTL_MS ? cached : null;
  }
}

module.exports = { SgccClient, BALANCE_TTL_MS };
