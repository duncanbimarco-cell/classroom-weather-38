import { getStore } from "@netlify/blobs";

const ORIGIN = "https://duncanbimarco-cell.github.io";
const ROSTER = [
  "刘绮璇", "魏静明", "姚红", "张东华", "汪秀华", "钟静", "陈腾飞",
  "杨晓萌", "闫大捷", "阴明", "王岩", "连天月", "刘文娜", "韩复生",
  "孙颖", "彭锦辉", "曹京京", "刁博雅", "曹峥", "郑娇娇",
].map((name, index) => ({ id: index + 1, name }));
const SETTINGS_KEY = "settings";
const MAX_BODY_BYTES = 8192;

function corsHeaders(origin) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  };
  if (origin === ORIGIN) {
    headers["access-control-allow-origin"] = ORIGIN;
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
    headers["access-control-allow-headers"] = "Content-Type";
    headers.vary = "Origin";
  }
  return headers;
}

function json(data, status, origin) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(origin) });
}

function fail(message, status = 400, origin) {
  return json({ ok: false, message }, status, origin);
}

function envCode(key) {
  const value = process.env[key];
  return typeof value === "string" && value.length >= 32 ? value : null;
}

function codeMatches(given, expected) {
  return Boolean(expected && typeof given === "string" && given === expected);
}

async function formData(request) {
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) throw new Error("请求内容过大");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) throw new Error("请求内容过大");
  if (!raw) return {};
  const type = request.headers.get("content-type") || "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    throw new Error("请求格式不正确");
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

function cleanSeatId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id >= 1 && id <= ROSTER.length ? id : null;
}

function cleanWeather(value) {
  const weather = Number(value);
  return Number.isInteger(weather) && weather >= 1 && weather <= 5 ? weather : null;
}

function storeKey(phase, id) {
  return "response/" + phase + "/" + id;
}

async function settings(store) {
  return (await store.get(SETTINGS_KEY, { type: "json" })) || { phase: "pre", open: true };
}

async function adminData(store) {
  const config = await settings(store);
  const entries = await Promise.all(ROSTER.map(async (person) => {
    const [pre, post] = await Promise.all([
      store.get(storeKey("pre", person.id), { type: "json" }),
      store.get(storeKey("post", person.id), { type: "json" }),
    ]);
    return {
      ...person,
      pre: pre?.weather ?? null,
      post: post?.weather ?? null,
      created_at: pre?.saved_at ?? post?.saved_at ?? null,
      updated_at: [pre?.saved_at, post?.saved_at].filter(Boolean).sort().at(-1) || null,
    };
  }));
  return { ok: true, config, expected_teachers: ROSTER.length, entries };
}

async function setSettings(store, phase, open) {
  const next = { phase, open, updated_at: new Date().toISOString() };
  await store.setJSON(SETTINGS_KEY, next);
  return next;
}

function surveyUrl(code, request) {
  const host = process.env.SURVEY_PAGE_URL || new URL("/teacher/", request.url).toString();
  return host + "?code=" + encodeURIComponent(code);
}

export default async (request) => {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  let path = url.pathname;
  const functionPrefix = "/.netlify/functions/api";
  if (path.startsWith(functionPrefix)) path = "/api" + path.slice(functionPrefix.length);
  if (origin && origin !== ORIGIN && !origin.endsWith(".netlify.app")) {
    return fail("不允许的来源", 403, null);
  }
  if (request.method === "OPTIONS") {
    if (origin !== ORIGIN && !origin?.endsWith(".netlify.app")) return fail("不允许的来源", 403, null);
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (path === "/api/health" && request.method === "GET") {
    return json({ ok: true, service: "teacher-weather-cloud", version: 1 }, 200, origin);
  }
  if (!["GET", "POST"].includes(request.method)) return fail("不支持的请求方式", 405, origin);

  const isAdmin = path.startsWith("/api/admin/");
  const expectedCode = envCode(isAdmin ? "ADMIN_CODE" : "CLASS_CODE");
  if (!expectedCode) return fail("云端尚未设置问卷口令和管理口令", 503, origin);

  let body = {};
  if (request.method === "POST") {
    try {
      body = await formData(request);
    } catch (error) {
      return fail(error.message, 400, origin);
    }
  }

  const suppliedCode = body.code || url.searchParams.get("code");
  if (!codeMatches(suppliedCode, expectedCode)) {
    return fail(isAdmin ? "管理口令不正确" : "问卷链接无效", 401, origin);
  }

  const store = getStore("teacher-weather-class-data");
  try {
    if (path === "/api/config" && ["GET", "POST"].includes(request.method)) {
      return json({ ok: true, ...(await settings(store)), roster: ROSTER }, 200, origin);
    }

    if (path === "/api/submit" && request.method === "POST") {
      const current = await settings(store);
      if (!current.open) return fail("问卷暂未开放，请联系授课老师。", 409, origin);
      const seatId = cleanSeatId(body.seat_id);
      const weather = cleanWeather(body.weather);
      if (!seatId) return fail("请从名单中选择自己的姓名。", 400, origin);
      if (!weather) return fail("请选择一种心情天气。", 400, origin);
      if (body.phase !== current.phase) return fail("填写阶段刚刚切换，请刷新页面后重试。", 409, origin);
      const savedAt = new Date().toISOString();
      await store.setJSON(storeKey(current.phase, seatId), { weather, saved_at: savedAt });
      return json({
        ok: true,
        seat_id: seatId,
        name: ROSTER[seatId - 1].name,
        phase: current.phase,
        weather,
        saved_at: savedAt,
      }, 200, origin);
    }

    if (path === "/api/admin/data" && request.method === "POST") {
      return json(await adminData(store), 200, origin);
    }

    if (path === "/api/admin/link" && request.method === "POST") {
      return json({ ok: true, survey_url: surveyUrl(envCode("CLASS_CODE"), request) }, 200, origin);
    }

    if (path === "/api/admin/phase" && request.method === "POST") {
      if (!["pre", "post"].includes(body.phase) || !["true", "false"].includes(body.open)) {
        return fail("阶段设置无效", 400, origin);
      }
      await setSettings(store, body.phase, body.open === "true");
      return json(await adminData(store), 200, origin);
    }

    if (path === "/api/admin/delete" && request.method === "POST") {
      const seatId = cleanSeatId(body.id);
      if (!seatId) return fail("席位编号无效", 400, origin);
      await Promise.all([
        store.delete(storeKey("pre", seatId)),
        store.delete(storeKey("post", seatId)),
      ]);
      return json(await adminData(store), 200, origin);
    }

    if (path === "/api/admin/reset" && request.method === "POST") {
      if (body.confirm !== "清空全部数据") return fail("请先确认清空操作", 400, origin);
      await Promise.all(ROSTER.flatMap(({ id }) => [
        store.delete(storeKey("pre", id)),
        store.delete(storeKey("post", id)),
      ]));
      await setSettings(store, "pre", true);
      return json(await adminData(store), 200, origin);
    }

    return fail("未找到接口", 404, origin);
  } catch (error) {
    console.error("teacher survey function error", error);
    return fail("云端暂时不可用，请稍后重试。", 500, origin);
  }
};
