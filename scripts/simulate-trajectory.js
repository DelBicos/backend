#!/usr/bin/env node
/**
 * Simula o deslocamento de um profissional de teste do Panorâmico Shopping
 * (Sorocaba) até a Fatec Votorantim, para demonstrar o mapa em tempo real.
 *
 * O cliente do agendamento assiste ao trajeto na tela do agendamento.
 * Uso normal: workflow "Iniciar trajeto de teste" (GitHub Actions).
 * Uso local:
 *   API_URL=https://... SECRET_KEY=... PROFESSIONAL_EMAIL=... node scripts/simulate-trajectory.js
 *
 * Passos:
 *   1. Acha o id do usuário pelo e-mail (consulta /api/user/me com tokens de teste).
 *   2. Escolhe o agendamento do profissional: o que já está "em deslocamento" ou,
 *      se não houver, o próximo confirmado.
 *   3. Prepara o agendamento: registra o aceite do termo de localização do
 *      usuário de teste, se faltar, troca o endereço do agendamento pela Fatec
 *      e marca "em deslocamento".
 *   4. Espera DELAY_SECONDS segundos e envia uma posição a cada 3 s durante 1 minuto.
 *   5. Registra a chegada como o app do profissional: POST /arrived (a API confere
 *      a distância até o endereço) e só então o aviso pelo socket.
 *
 * O endereço do agendamento é um endereço do cliente (a API não troca o endereço
 * de um agendamento), então ele é editado pelo próprio cliente, com
 * PUT /api/address/session/:id, e fica na Fatec. Ele não volta no fim: o app
 * recarrega o agendamento e o mapa mostraria o cliente longe de onde o
 * profissional chegou. O endereço anterior fica no log.
 *
 * Só para usuários de teste: o token é assinado com a SECRET_KEY da API.
 */

const jwt = require("jsonwebtoken");
const { io } = require("socket.io-client");

const API_URL = (process.env.API_URL || "").replace(/\/+$/, "");
const SECRET_KEY = process.env.SECRET_KEY || "";
const EMAIL = (process.env.PROFESSIONAL_EMAIL || "").trim().toLowerCase();

/** Espera antes da primeira posição, para dar tempo de abrir o mapa (input "delay" do workflow). */
const START_DELAY_MS = Number(process.env.DELAY_SECONDS || 0) * 1000;
/** Intervalo entre as posições. */
const STEP_MS = 3000;
/** Duração do trajeto, depois da espera inicial. */
const DURATION_MS = 60 * 1000;
/** Maior id procurado ao achar o usuário pelo e-mail. */
const MAX_USER_ID = Number(process.env.MAX_USER_ID || 1000);

/** Trajeto real pelas ruas (OpenStreetMap/OSRM): Panorâmico Shopping -> Fatec Votorantim, ~1,4 km. */
const ROUTE = [
  [-23.528103, -47.452573], [-23.528103, -47.452652], [-23.528106, -47.452816], [-23.528109, -47.45299],
  [-23.528116, -47.45315], [-23.528118, -47.45335], [-23.527831, -47.45354], [-23.527707, -47.453315],
  [-23.527655, -47.453189], [-23.527614, -47.453048], [-23.52735, -47.451715], [-23.527286, -47.451617],
  [-23.527204, -47.451234], [-23.527122, -47.45082], [-23.527074, -47.450594], [-23.527086, -47.450421],
  [-23.527139, -47.450333], [-23.527175, -47.450289], [-23.527219, -47.45026], [-23.527291, -47.450228],
  [-23.527388, -47.450193], [-23.527422, -47.450167], [-23.527446, -47.450128], [-23.527849, -47.450005],
  [-23.528166, -47.449911], [-23.528738, -47.449726], [-23.529009, -47.449692], [-23.529265, -47.449714],
  [-23.529495, -47.449772], [-23.529587, -47.449791], [-23.529689, -47.449829], [-23.529819, -47.44988],
  [-23.530077, -47.450004], [-23.530543, -47.450217], [-23.530645, -47.450265], [-23.531175, -47.450494],
  [-23.531322, -47.450556], [-23.531477, -47.450623], [-23.53152, -47.450636], [-23.531707, -47.450692],
  [-23.532355, -47.450907], [-23.532396, -47.450924], [-23.532449, -47.450942], [-23.532569, -47.450977],
  [-23.532608, -47.450988], [-23.532729, -47.451018], [-23.532861, -47.451029], [-23.532877, -47.451028],
  [-23.532893, -47.451015], [-23.53292, -47.450991], [-23.532955, -47.450947], [-23.532985, -47.450905],
  [-23.53301, -47.450843], [-23.533013, -47.450802], [-23.533009, -47.450756], [-23.532992, -47.450683],
  [-23.532945, -47.450631], [-23.532805, -47.450494], [-23.532537, -47.45027], [-23.532233, -47.449969],
  [-23.531674, -47.449415], [-23.531616, -47.449471],
];
const DESTINATION = ROUTE[ROUTE.length - 1];
/** Endereço usado no agendamento durante a simulação: a Fatec Votorantim. */
const FATEC_ADDRESS = {
  street: "Avenida Juscelino Kubitschek de Oliveira",
  number: "279",
  lat: -23.5312579,
  lng: -47.4496312,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toRad = (deg) => (deg * Math.PI) / 180;

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

/** Distância em metros entre dois pontos [lat, lng]. */
function distance([lat1, lng1], [lat2, lng2]) {
  const r = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

/** Direção em graus (0 = norte) de um ponto para o outro. */
function bearing([lat1, lng1], [lat2, lng2]) {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Ponto do trajeto a uma fração (0 a 1) do comprimento total, com a direção. */
function pointAt(fraction, legs, total) {
  let remaining = fraction * total;
  for (const leg of legs) {
    if (remaining <= leg.length || leg === legs[legs.length - 1]) {
      const t = leg.length === 0 ? 0 : Math.min(1, remaining / leg.length);
      return {
        latitude: leg.from[0] + (leg.to[0] - leg.from[0]) * t,
        longitude: leg.from[1] + (leg.to[1] - leg.from[1]) * t,
        heading: Math.round(bearing(leg.from, leg.to)),
      };
    }
    remaining -= leg.length;
  }
  return { latitude: DESTINATION[0], longitude: DESTINATION[1], heading: 0 };
}

function tokenFor(user) {
  return jwt.sign({ user }, SECRET_KEY, { algorithm: "HS256", expiresIn: "30m" });
}

async function api(path, token, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...options.headers },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

/** Procura o id do usuário pelo e-mail, de 20 em 20 ids. */
async function findUserByEmail(email) {
  for (let start = 1; start <= MAX_USER_ID; start += 20) {
    const ids = Array.from({ length: 20 }, (_, i) => start + i);
    const results = await Promise.all(ids.map(async (id) => {
      const { status, body } = await api("/api/user/me", tokenFor({ id }));
      if (status !== 200 || !body) return null;
      const me = body.user ?? body;
      return String(me.email ?? "").toLowerCase() === email ? { id, name: me.name, email: me.email } : null;
    }));
    const found = results.find(Boolean);
    if (found) return found;
  }
  return null;
}

/** Agendamento a simular: o que está em deslocamento, ou o próximo confirmado. */
function pickAppointment(appointments) {
  const inTransit = appointments.find((a) => a.status === "in_transit");
  if (inTransit) return inTransit;
  const now = Date.now();
  const confirmed = appointments
    .filter((a) => a.status === "confirmed")
    .sort((a, b) => Math.abs(new Date(a.start_time) - now) - Math.abs(new Date(b.start_time) - now));
  return confirmed[0] ?? null;
}

/** Troca o endereço do agendamento (e do cliente) pela Fatec. */
async function moveAddressToFatec(appointment) {
  const address = appointment.Address;
  const clientUserId = appointment.Client?.user_id;
  if (!address?.id || !clientUserId) fail("O agendamento não trouxe o endereço ou o cliente.");
  const clientToken = tokenFor({ id: clientUserId });
  const r = await api(`/api/address/session/${address.id}`, clientToken, { method: "PUT", body: JSON.stringify(FATEC_ADDRESS) });
  if (r.status !== 200) fail(`Não foi possível trocar o endereço do agendamento pela Fatec (HTTP ${r.status}).`);
  if (address.street !== FATEC_ADDRESS.street || address.number !== FATEC_ADDRESS.number) {
    console.log(`Endereço do agendamento trocado pela Fatec. Era: ${address.street}, ${address.number} (${address.lat}, ${address.lng}).`);
  }
}

async function main() {
  if (!API_URL || !SECRET_KEY || !EMAIL) fail("Defina API_URL, SECRET_KEY e PROFESSIONAL_EMAIL.");

  if (!Number.isFinite(START_DELAY_MS) || START_DELAY_MS < 0) fail("DELAY_SECONDS deve ser um número de segundos.");
  console.log(`Ambiente: ${API_URL}`);
  // Token com chave errada volta 401; com a chave certa, 200 ou 404 (id sem usuário).
  const probe = await api("/api/user/me", tokenFor({ id: 1 }));
  if (probe.status === 401) fail("A API recusou o token: a SECRET_KEY deste ambiente não confere.");
  console.log(`Procurando o usuário ${EMAIL}...`);
  const user = await findUserByEmail(EMAIL);
  if (!user) fail(`Usuário ${EMAIL} não encontrado neste ambiente (ou a SECRET_KEY não confere).`);
  const token = tokenFor(user);
  console.log(`Usuário encontrado: ${user.name} (id ${user.id}).`);

  const list = await api(`/api/appointments/user/${user.id}?role=professional`, token);
  if (list.status !== 200 || !Array.isArray(list.body)) fail(`Não foi possível listar os agendamentos (HTTP ${list.status}).`);
  const appointment = pickAppointment(list.body);
  if (!appointment) {
    fail(`${user.name} não tem agendamento confirmado nem em deslocamento. Crie um agendamento com esse profissional e confirme o pagamento antes.`);
  }
  const client = appointment.Client?.User?.name ?? "cliente";
  console.log(`Agendamento ${appointment.id} com ${client} (status: ${appointment.status}, início: ${appointment.start_time}).`);

  const consent = await api("/api/user/location-consent", token);
  if (consent.body?.accepted !== true) {
    const r = await api("/api/user/location-consent", token, { method: "POST" });
    if (r.status !== 200) fail(`Não foi possível registrar o termo de localização (HTTP ${r.status}).`);
    console.log("Termo de localização do usuário de teste registrado.");
  }

  await moveAddressToFatec(appointment);
  await travel(appointment, token);
  console.log("Chegou à Fatec Votorantim. Simulação concluída.");
}

/** Marca "em deslocamento", percorre o trajeto e registra a chegada pela API. */
async function travel(appointment, token) {
  if (appointment.status !== "in_transit") {
    const r = await api(`/api/appointments/${appointment.id}/in-transit`, token, { method: "POST" });
    if (r.status !== 200) throw new Error(`Não foi possível marcar "em deslocamento" (HTTP ${r.status}): ${JSON.stringify(r.body)}`);
    console.log("Agendamento marcado como em deslocamento.");
  }

  const socket = io(API_URL, { auth: { token }, transports: ["websocket"], reconnection: true });
  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", (error) => reject(new Error(`Socket: ${error.message}`)));
  });
  socket.emit("appointment:join", appointment.numeric_id);

  const legs = ROUTE.slice(1).map((to, i) => ({ from: ROUTE[i], to, length: distance(ROUTE[i], to) }));
  const total = legs.reduce((sum, leg) => sum + leg.length, 0);
  const steps = Math.round(DURATION_MS / STEP_MS);
  const speed = total / (DURATION_MS / 1000);
  console.log(`Trajeto: ${Math.round(total)} m em ${steps} posições, uma a cada ${STEP_MS / 1000} s (${Math.round(DURATION_MS / 1000)} s no total).`);

  if (START_DELAY_MS > 0) {
    console.log(`Esperando ${START_DELAY_MS / 1000} s antes de sair, para dar tempo de abrir o mapa.`);
    await sleep(START_DELAY_MS);
  }

  let point = null;
  for (let i = 1; i <= steps; i += 1) {
    await sleep(STEP_MS);
    point = pointAt(i / steps, legs, total);
    socket.emit("location:send", {
      appointment_id: appointment.numeric_id,
      latitude: Number(point.latitude.toFixed(6)),
      longitude: Number(point.longitude.toFixed(6)),
      heading: point.heading,
      speed: Number(speed.toFixed(1)),
      // Destino do aviso de proximidade: o endereço do agendamento, como no app.
      dest_lat: FATEC_ADDRESS.lat,
      dest_lng: FATEC_ADDRESS.lng,
    });
    console.log(`  ${String(i).padStart(2)}/${steps}  ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`);
  }

  // Como o app do profissional: a API confere a distância e marca "chegou"; só então o aviso.
  const arrived = await api(`/api/appointments/${appointment.id}/arrived`, token, {
    method: "POST",
    body: JSON.stringify({ latitude: point.latitude, longitude: point.longitude }),
  });
  if (arrived.status !== 200) {
    socket.disconnect();
    throw new Error(`A API recusou a chegada (HTTP ${arrived.status}): ${JSON.stringify(arrived.body)}`);
  }
  console.log("Chegada confirmada pela API.");
  socket.emit("location:arrived", { appointment_id: appointment.numeric_id });
  await sleep(1000);
  socket.disconnect();
}

main().catch((error) => fail(error.message));
