/**
 * Drive Player ログイン維持サーバー（Google Apps Script）
 *
 * 役割：Googleの「リフレッシュトークン（ログインを維持する鍵）」をここで預かり、
 *       アプリから頼まれたら1時間有効のアクセストークンを発行し直す。
 *       鍵そのものはアプリ（ブラウザ）側には渡さない。
 *
 * 設定（プロジェクトの設定 → スクリプト プロパティ）：
 *   CLIENT_ID     … Google Cloud の OAuth クライアントID（…apps.googleusercontent.com）
 *   CLIENT_SECRET … 同じクライアントの「クライアント シークレット」
 *
 * デプロイ：デプロイ → 新しいデプロイ → 種類「ウェブアプリ」
 *   次のユーザーとして実行：自分
 *   アクセスできるユーザー：全員
 */

function doGet() {
  return json_({ ok: true, service: 'drive-player-auth' });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ error: 'bad_request' });
  }
  try {
    if (req.action === 'exchange') return json_(exchange_(req.code));
    if (req.action === 'refresh') return json_(refresh_(req.session));
    if (req.action === 'logout') return json_(logout_(req.session));
    return json_({ error: 'unknown_action' });
  } catch (err) {
    return json_({ error: String((err && err.message) || err) });
  }
}

/** ログイン直後：認可コード → リフレッシュトークン（保管）＋アクセストークン */
function exchange_(code) {
  if (!code) return { error: 'no_code' };
  var t = tokenRequest_({ code: code, grant_type: 'authorization_code', redirect_uri: 'postmessage' });
  if (!t.refresh_token) return { error: 'no_refresh_token' };
  var session = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props_().setProperty(key_(session), JSON.stringify({ rt: t.refresh_token, at: new Date().toISOString() }));
  return { session: session, access_token: t.access_token, expires_in: t.expires_in, scope: t.scope };
}

/** 1時間ごと：保管している鍵でアクセストークンを発行し直す */
function refresh_(session) {
  if (!session) return { error: 'no_session' };
  var k = key_(session);
  var raw = props_().getProperty(k);
  if (!raw) return { error: 'invalid_session' };
  var rt = JSON.parse(raw).rt;
  try {
    var t = tokenRequest_({ refresh_token: rt, grant_type: 'refresh_token' });
    return { access_token: t.access_token, expires_in: t.expires_in };
  } catch (err) {
    if (String(err.message) === 'invalid_grant') {
      props_().deleteProperty(k); // 鍵が無効（アクセス取り消し・期限切れ）→ 破棄して再ログインしてもらう
      return { error: 'invalid_grant' };
    }
    throw err;
  }
}

/** ログアウト：鍵をGoogle側でも無効化して削除 */
function logout_(session) {
  if (!session) return { ok: true };
  var k = key_(session);
  var raw = props_().getProperty(k);
  if (raw) {
    UrlFetchApp.fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(JSON.parse(raw).rt),
      { method: 'post', muteHttpExceptions: true });
    props_().deleteProperty(k);
  }
  return { ok: true };
}

function tokenRequest_(payload) {
  var p = props_();
  payload.client_id = p.getProperty('CLIENT_ID');
  payload.client_secret = p.getProperty('CLIENT_SECRET');
  if (!payload.client_id || !payload.client_secret) throw new Error('server_not_configured');
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', payload: payload, muteHttpExceptions: true });
  var data = JSON.parse(res.getContentText());
  if (res.getResponseCode() !== 200) throw new Error(data.error || ('http_' + res.getResponseCode()));
  return data;
}

// セッションIDはそのまま保存せず、ハッシュ値をキーにする
function key_(session) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(session));
  return 's_' + Utilities.base64EncodeWebSafe(d).replace(/=+$/, '');
}

function props_() { return PropertiesService.getScriptProperties(); }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 動作確認用：エディタで実行すると設定済みかどうかをログに出す */
function checkSetup() {
  var p = props_();
  Logger.log('CLIENT_ID: ' + (p.getProperty('CLIENT_ID') ? 'OK' : '未設定'));
  Logger.log('CLIENT_SECRET: ' + (p.getProperty('CLIENT_SECRET') ? 'OK' : '未設定'));
  UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', payload: { grant_type: 'x' }, muteHttpExceptions: true });
  Logger.log('外部通信の許可: OK');
}
