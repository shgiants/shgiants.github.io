// 웹캠 스쿼트 카운터 v1
// 영상은 브라우저 안에서만 처리하고 어디에도 보내거나 저장하지 않는다.
// 자세 추정은 Google MediaPipe Pose Landmarker(lite)를 쓴다.
import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_PATH = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

// MediaPipe 관절 번호
const L = { shoulder: 11, hip: 23, knee: 25, ankle: 27 };
const R = { shoulder: 12, hip: 24, knee: 26, ankle: 28 };
const BONES = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];

const STAND_DEG = 160;   // 이보다 펴지면 선 자세
const DOWN_DEG = 140;    // 이보다 굽으면 앉기 시작
const JUMP_DEG = 45;     // 한 프레임에 이만큼 바뀌면 튄 프레임으로 본다
const MIN_VIS = 0.5;     // 관절이 보인다고 볼 최소 가시성

const $ = (id) => document.getElementById(id);
const ui = {
  video: $("video"), canvas: $("overlay"), placeholder: $("placeholder"),
  start: $("start"), reset: $("reset"), target: $("target"), voice: $("voice"),
  count: $("count"), knee: $("knee"), depth: $("depth"), partial: $("partial"), glitch: $("glitch"),
  feedback: $("feedback"), status: $("status"),
};

let landmarker = null;
let stream = null;
let running = false;
let lastVideoTime = -1;

const s = {
  count: 0, partial: 0, glitches: 0, jumpRun: 0,
  phase: "up", minKnee: 180, knee: null,
};

function setStatus(text) { ui.status.textContent = text; }
function setFeedback(text, kind = "") {
  ui.feedback.textContent = text;
  ui.feedback.className = "feedback" + (kind ? " " + kind : "");
}

function angle3(a, b, c) {
  const v1 = [a.x - b.x, a.y - b.y, a.z - b.z];
  const v2 = [c.x - b.x, c.y - b.y, c.z - b.z];
  const dot = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
  const n = Math.hypot(...v1) * Math.hypot(...v2);
  if (!n) return null;
  return (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
}

function sideVisible(lm, side) {
  return [side.hip, side.knee, side.ankle].every((i) => (lm[i].visibility ?? 0) >= MIN_VIS);
}

// 보이는 쪽 다리의 무릎 각도(3D). 양쪽이 다 보이면 평균.
function kneeAngle(lm2d, lm3d) {
  const vals = [];
  for (const side of [L, R]) {
    if (sideVisible(lm2d, side)) {
      const a = angle3(lm3d[side.hip], lm3d[side.knee], lm3d[side.ankle]);
      if (a !== null) vals.push(a);
    }
  }
  if (!vals.length) return null;
  return vals.reduce((p, q) => p + q, 0) / vals.length;
}

function say(text) {
  if (!ui.voice.checked || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ko-KR";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

function render() {
  ui.count.textContent = s.count;
  ui.knee.textContent = s.knee === null ? "–" : `${Math.round(s.knee)}°`;
  ui.partial.textContent = `${s.partial}회`;
  ui.glitch.textContent = `${s.glitches}프레임`;
}

function update(raw) {
  if (raw === null) {
    s.knee = null;
    setFeedback("머리부터 발끝까지 화면에 보이게 서 주세요.", "warn");
    return;
  }
  // 튀는 프레임 거르기: 직전 값에서 갑자기 크게 바뀌면 버린다.
  // 몇 프레임 계속 이어지면 실제 움직임으로 보고 받아들인다.
  if (s.knee !== null && Math.abs(raw - s.knee) > JUMP_DEG && s.jumpRun < 4) {
    s.jumpRun += 1;
    s.glitches += 1;
    return;
  }
  s.jumpRun = 0;
  s.knee = s.knee === null ? raw : s.knee * 0.6 + raw * 0.4;

  const target = Number(ui.target.value);
  if (s.phase === "up" && s.knee < DOWN_DEG) {
    s.phase = "down";
    s.minKnee = s.knee;
  } else if (s.phase === "down") {
    s.minKnee = Math.min(s.minKnee, s.knee);
    ui.depth.textContent = `${Math.round(s.minKnee)}°`;
    if (s.knee > STAND_DEG) {
      s.phase = "up";
      const low = Math.round(s.minKnee);
      if (s.minKnee <= target) {
        s.count += 1;
        setFeedback(`좋아요! ${s.count}회. 가장 깊을 때 무릎 ${low}°`, "good");
        say(String(s.count));
      } else {
        s.partial += 1;
        setFeedback(`조금 더 앉아 보세요. 가장 깊을 때 ${low}°, 목표는 ${target}° 이하예요.`, "warn");
      }
    }
  } else if (s.phase === "up" && ui.feedback.classList.contains("warn") && ui.feedback.textContent.startsWith("머리부터")) {
    setFeedback("좋아요, 보여요. 스쿼트를 시작하세요.");
  }
}

function draw(lm2d) {
  const c = ui.canvas;
  const w = ui.video.videoWidth, h = ui.video.videoHeight;
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext("2d");
  g.clearRect(0, 0, w, h);
  if (!lm2d) return;
  g.lineWidth = Math.max(3, w / 220);
  g.strokeStyle = "rgba(255, 255, 255, 0.85)";
  for (const [a, b] of BONES) {
    const p = lm2d[a], q = lm2d[b];
    if ((p.visibility ?? 0) < MIN_VIS || (q.visibility ?? 0) < MIN_VIS) continue;
    g.beginPath(); g.moveTo(p.x * w, p.y * h); g.lineTo(q.x * w, q.y * h); g.stroke();
  }
  g.fillStyle = "#FF7A59";
  for (const i of [L.hip, L.knee, L.ankle, R.hip, R.knee, R.ankle]) {
    const p = lm2d[i];
    if ((p.visibility ?? 0) < MIN_VIS) continue;
    g.beginPath(); g.arc(p.x * w, p.y * h, Math.max(5, w / 120), 0, Math.PI * 2); g.fill();
  }
}

function loop() {
  if (!running) return;
  if (ui.video.readyState >= 2 && ui.video.currentTime !== lastVideoTime) {
    lastVideoTime = ui.video.currentTime;
    const res = landmarker.detectForVideo(ui.video, performance.now());
    const lm2d = res.landmarks && res.landmarks[0];
    const lm3d = res.worldLandmarks && res.worldLandmarks[0];
    draw(lm2d);
    update(lm2d && lm3d ? kneeAngle(lm2d, lm3d) : null);
    render();
  }
  requestAnimationFrame(loop);
}

async function loadModel() {
  setStatus("자세 인식 모델을 불러오는 중이에요 (처음 한 번, 약 6 MB)…");
  const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: "VIDEO", numPoses: 1,
  });
  try {
    return await PoseLandmarker.createFromOptions(vision, opts("GPU"));
  } catch (e) {
    return await PoseLandmarker.createFromOptions(vision, opts("CPU"));
  }
}

async function start() {
  ui.start.disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("no-camera-api");
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 } }, audio: false });
    ui.video.srcObject = stream;
    await ui.video.play();
    ui.placeholder.hidden = true;
    if (!landmarker) landmarker = await loadModel();
    setStatus("작동 중 · 영상은 이 기기 밖으로 나가지 않아요.");
    setFeedback("머리부터 발끝까지 화면에 보이게 서 주세요.", "warn");
    running = true;
    ui.start.textContent = "카메라 끄기";
    ui.start.classList.remove("primary");
    ui.start.disabled = false;
    ui.start.onclick = stop;
    requestAnimationFrame(loop);
  } catch (e) {
    const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
    const missing = e && (e.name === "NotFoundError" || e.message === "no-camera-api");
    setStatus(denied ? "카메라 권한이 거부됐어요. 주소창의 카메라 아이콘에서 허용한 뒤 다시 눌러 주세요."
      : missing ? "이 기기에서 카메라를 찾지 못했어요."
      : "시작하지 못했어요. 페이지를 새로 고친 뒤 다시 시도해 주세요.");
    ui.start.disabled = false;
    stopTracks();
  }
}

function stopTracks() {
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
}

function stop() {
  running = false;
  stopTracks();
  ui.video.srcObject = null;
  ui.placeholder.hidden = false;
  draw(null);
  setStatus("카메라를 껐어요.");
  ui.start.textContent = "카메라 켜고 시작";
  ui.start.classList.add("primary");
  ui.start.onclick = start;
}

function reset() {
  Object.assign(s, { count: 0, partial: 0, glitches: 0, jumpRun: 0, phase: "up", minKnee: 180 });
  ui.depth.textContent = "–";
  setFeedback(running ? "횟수를 초기화했어요." : "카메라를 켜면 여기에 피드백이 나와요.");
  render();
}

ui.start.onclick = start;
ui.reset.onclick = reset;
render();
