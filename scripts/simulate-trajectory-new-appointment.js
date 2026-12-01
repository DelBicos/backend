#!/usr/bin/env node
/**
 * Simula um atendimento completo para demonstrar o mapa em tempo real: cria um
 * agendamento novo entre o profissional e o cliente escolhidos, com endereço na
 * Fatec Votorantim, e leva o profissional do Panorâmico Shopping até lá.
 *
 * Copia de scripts/simulate-trajectory.js, que usa um agendamento já existente.
 * Uso normal: workflow "Iniciar trajeto com novo agendamento" (GitHub Actions).
 * Uso local:
 *   API_URL=https://... SECRET_KEY=... PROFESSIONAL_EMAIL=... CLIENT_EMAIL=... \
 *     node scripts/simulate-trajectory-new-appointment.js
 *
 * Passos:
 *   1. Acha o profissional e o cliente pelo e-mail.
 *   2. Cria um endereço novo do cliente na Fatec (os outros endereços não mudam).
 *   3. Cria o agendamento como o cliente, no primeiro horário livre do
 *      profissional a partir da próxima hora cheia, com o primeiro serviço ativo.
 *   4. O profissional aceita o agendamento e registra o termo de localização.
 *   5. Marca "em deslocamento", espera DELAY_SECONDS segundos, envia uma posição a cada 3 s durante 1 min e
 *      registra a chegada por POST /arrived, como o app do profissional.
 *
 * Só para usuários de teste: os tokens são assinados com a SECRET_KEY da API.
 */

const jwt = require("jsonwebtoken");
const { io } = require("socket.io-client");

const API_URL = (process.env.API_URL || "").replace(/\/+$/, "");
const SECRET_KEY = process.env.SECRET_KEY || "";
const EMAIL = (process.env.PROFESSIONAL_EMAIL || "").trim().toLowerCase();
const CLIENT_EMAIL = (process.env.CLIENT_EMAIL || "").trim().toLowerCase();
/** Quantos horários (de hora em hora) tentar até o profissional aceitar o agendamento. */
const MAX_SLOT_ATTEMPTS = 72;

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
  // Campos obrigatórios para criar um endereço (POST /api/address/session); CEP do ViaCEP.
  neighborhood: "Centro",
  city: "Votorantim",
  state: "SP",
  country_iso: "BR",
  postal_code: "18110008",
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


/** Primeiro serviço ativo do profissional. */
async function firstActiveService(token) {
  const r = await api("/api/services/my", token);
  const services = Array.isArray(r.body) ? r.body : r.body?.data;
  const service = Array.isArray(services) ? services.find((s) => s.active !== false) : null;
  if (r.status !== 200 || !service) fail(`O profissional não tem serviço ativo (HTTP ${r.status}).`);
  return service;
}

/** Cria o agendamento como o cliente, tentando de hora em hora até achar horário livre. */
async function createAppointment(clientToken, professionalId, serviceId, addressId) {
  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  let last = null;
  for (let i = 1; i <= MAX_SLOT_ATTEMPTS; i += 1) {
    const startTime = new Date(start.getTime() + i * 60 * 60 * 1000).toISOString();
    last = await api("/api/appointments", clientToken, {
      method: "POST",
      body: JSON.stringify({ professional_id: professionalId, service_id: serviceId, address_id: addressId, start_time: startTime }),
    });
    if (last.status === 200 || last.status === 201) {
      // A criação devolve o registro cru: id numérico e short_id (o id público).
      const created = last.body?.appointment ?? last.body;
      console.log(`Agendamento ${created.short_id} criado para ${startTime}.`);
      return created;
    }
    // Horário fora da agenda ou ocupado: tenta o próximo. Outros erros param aqui.
    if (last.status !== 400 && last.status !== 409) break;
  }
  fail(`Não foi possível criar o agendamento (HTTP ${last?.status}): ${JSON.stringify(last?.body)}`);
}

async function main() {
  if (!API_URL || !SECRET_KEY || !EMAIL || !CLIENT_EMAIL) fail("Defina API_URL, SECRET_KEY, PROFESSIONAL_EMAIL e CLIENT_EMAIL.");
  if (EMAIL === CLIENT_EMAIL) fail("Escolha um cliente diferente do profissional.");

  if (!Number.isFinite(START_DELAY_MS) || START_DELAY_MS < 0) fail("DELAY_SECONDS deve ser um número de segundos.");
  console.log(`Ambiente: ${API_URL}`);
  // Token com chave errada volta 401; com a chave certa, 200 ou 404 (id sem usuário).
  const probe = await api("/api/user/me", tokenFor({ id: 1 }));
  if (probe.status === 401) fail("A API recusou o token: a SECRET_KEY deste ambiente não confere.");

  const professional = await findUserByEmail(EMAIL);
  if (!professional) fail(`Profissional ${EMAIL} não encontrado neste ambiente.`);
  const client = await findUserByEmail(CLIENT_EMAIL);
  if (!client) fail(`Cliente ${CLIENT_EMAIL} não encontrado neste ambiente.`);
  const token = tokenFor(professional);
  const clientToken = tokenFor(client);
  console.log(`Profissional: ${professional.name} (id ${professional.id}). Cliente: ${client.name} (id ${client.id}).`);

  const me = await api("/api/user/me", token);
  const professionalId = me.body?.user?.professional_id;
  if (!professionalId) fail(`${professional.name} não tem perfil de profissional.`);
  const service = await firstActiveService(token);

  const address = await api("/api/address/session", clientToken, { method: "POST", body: JSON.stringify(FATEC_ADDRESS) });
  if (address.status !== 201 && address.status !== 200) {
    fail(`Não foi possível criar o endereço na Fatec (HTTP ${address.status}): ${JSON.stringify(address.body)}`);
  }
  console.log(`Endereço novo do cliente na Fatec (id ${address.body.id}).`);

  const created = await createAppointment(clientToken, professionalId, service.id, address.body.id);
  const accepted = await api(`/api/appointments/${created.short_id}`, token, { method: "PUT", body: JSON.stringify({ status: "confirmed" }) });
  if (accepted.status !== 200) fail(`O profissional não conseguiu aceitar o agendamento (HTTP ${accepted.status}): ${JSON.stringify(accepted.body)}`);
  console.log(`Agendamento aceito: ${service.title ?? "serviço"} com ${client.name}.`);

  const consent = await api("/api/user/location-consent", token);
  if (consent.body?.accepted !== true) {
    const r = await api("/api/user/location-consent", token, { method: "POST" });
    if (r.status !== 200) fail(`Não foi possível registrar o termo de localização (HTTP ${r.status}).`);
    console.log("Termo de localização do profissional registrado.");
  }

  // O socket usa o id numérico, que vem na lista de agendamentos do profissional.
  const list = await api(`/api/appointments/user/${professional.id}?role=professional`, token);
  const appointment = Array.isArray(list.body) ? list.body.find((a) => a.numeric_id === created.id) : null;
  if (!appointment) fail(`O agendamento ${created.short_id} não apareceu na lista do profissional.`);

  console.log("Abra o app como o cliente, em Agendamentos, para acompanhar no mapa.");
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
