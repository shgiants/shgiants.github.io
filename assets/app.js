// 웹캠 스쿼트 카운터 (v2: 계산 로직을 motion-engine.js로 분리)
// 영상은 브라우저 안에서만 처리하고 어디에도 보내거나 저장하지 않는다.
// 자세 추정은 Google MediaPipe Pose Landmarker(lite)를 쓴다.
import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { BONES, JOINTS, createSquatCounter, fromMediaPipe } from "./motion-engine.js";

const WASM_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_PATH = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const $ = (id) => document.getElementById(id);
const ui = {
  video: $("video"), canvas: $("overlay"), placeholder: $("placeholder"),
  start: $("start"), reset: $("reset"), target: $("target"), voice: $("voice"),
  count: $("count"), knee: $("knee"), depth: $("depth"), partial: $("partial"), glitch: $("glitch"),
  feedback: $("feedback"), status: $("status"),
};
const MIN_VIS = 0.5;     // 관절이 보인다고 볼 최소 가시성 (그리기용)
const LEG_JOINTS = [JOINTS.leftHip, JOINTS.leftKnee, JOINTS.leftAnkle, JOINTS.rightHip, JOINTS.rightKnee, JOINTS.rightAnkle];

let landmarker = null;
let stream = null;
let running = false;
let lastVideoTime = -1;

// 횟수 세기·각도 계산은 motion-engine.js가 한다 (앱 회사용 SDK와 같은 API).
const counter = createSquatCounter({ targetDeg: Number(ui.target.value), minVisibility: MIN_VIS });
ui.target.onchange = () => counter.setTarget(Number(ui.target.value));

function setStatus(text) { ui.status.textContent = text; }
function setFeedback(text, kind = "") {
  ui.feedback.textContent = text;
  ui.feedback.className = "feedback" + (kind ? " " + kind : "");
}

function say(text) {
  if (!ui.voice.checked || !("speechSynthesis" in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ko-KR";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

function render() {
  const st = counter.state;
  ui.count.textContent = st.reps;
  ui.knee.textContent = st.angleDeg === null ? "–" : `${Math.round(st.angleDeg)}°`;
  ui.depth.textContent = st.depthDeg === null ? "–" : `${Math.round(st.depthDeg)}°`;
  ui.partial.textContent = `${st.partialReps}회`;
  ui.glitch.textContent = `${st.rejectedFrames}프레임`;
}

function showEvents(events) {
  let counted = false;
  for (const e of events) {
    if (e.type === "rep") {
      counted = true;
      setFeedback(`좋아요! ${e.reps}회. 가장 깊을 때 무릎 ${Math.round(e.minDeg)}°`, "good");
      say(String(e.reps));
    } else if (e.type === "partial") {
      counted = true;
      setFeedback(`조금 더 앉아 보세요. 가장 깊을 때 ${Math.round(e.minDeg)}°, 목표는 ${e.targetDeg}° 이하예요.`, "warn");
    } else if (e.type === "lost") {
      setFeedback("머리부터 발끝까지 화면에 보이게 서 주세요.", "warn");
    } else if (e.type === "found" && !counted && counter.state.phase === "up") {
      setFeedback("좋아요, 보여요. 스쿼트를 시작하세요.");
    }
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
  for (const i of LEG_JOINTS) {
    const p = lm2d[i];
    if ((p.visibility ?? 0) < MIN_VIS) continue;
    g.beginPath(); g.arc(p.x * w, p.y * h, Math.max(5, w / 120), 0, Math.PI * 2); g.fill();
  }
}

function loop() {
  if (!running) return;
  if (ui.video.readyState >= 2 && ui.video.currentTime !== lastVideoTime) {
    lastVideoTime = ui.video.currentTime;
    const pose = fromMediaPipe(landmarker.detectForVideo(ui.video, performance.now()));
    draw(pose && pose.points2d);
    showEvents(counter.update(pose).events);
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
  counter.reset();
  setFeedback(running ? "횟수를 초기화했어요." : "카메라를 켜면 여기에 피드백이 나와요.");
  render();
}

ui.start.onclick = start;
ui.reset.onclick = reset;
render();
