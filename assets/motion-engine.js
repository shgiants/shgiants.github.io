// 웹캠 3D 동작 인식 엔진 — 동작 계산 모듈 (SDK 초안)
//
// 화면(DOM)도, 자세 인식 모델도 모르는 순수 계산 모듈이다.
// 자세 인식 모델이 내놓은 관절 좌표(pose)를 넣으면 관절 각도와 반복 횟수를 돌려준다.
// 지금은 Google MediaPipe Pose Landmarker를 쓰고(fromMediaPipe), 자체 모델이 나오면
// 같은 pose 형식으로 바꿔 넣기만 하면 된다. 앱은 이 모듈의 API만 쓰면 된다.
//
// pose 형식 (MediaPipe BlazePose 33개 관절 순서):
//   { points2d: [{ x, y, visibility }] × 33,   // 화면 좌표 0~1, 가시성 0~1
//     points3d: [{ x, y, z }] × 33 }            // 미터, 엉덩이 중심
//
// 사용 예:
//   import { createSquatCounter, fromMediaPipe } from "./motion-engine.js";
//   const counter = createSquatCounter({ targetDeg: 100 });
//   const { events, state } = counter.update(fromMediaPipe(result));
//   for (const e of events) if (e.type === "rep") console.log(e.reps, e.minDeg);

export const VERSION = "0.1.0";

/** MediaPipe BlazePose 관절 번호 (엔진의 기본 관절 순서) */
export const JOINTS = Object.freeze({
  nose: 0,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16,
  leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
  leftFootIndex: 31, rightFootIndex: 32,
});

/** 그리기용 뼈대 연결 (관절 번호 쌍) */
export const BONES = Object.freeze([
  [11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32],
]);

const LEGS = [
  { hip: JOINTS.leftHip, knee: JOINTS.leftKnee, ankle: JOINTS.leftAnkle },
  { hip: JOINTS.rightHip, knee: JOINTS.rightKnee, ankle: JOINTS.rightAnkle },
];

/** MediaPipe PoseLandmarker 결과 → 엔진 pose. 사람이 없으면 null. */
export function fromMediaPipe(result) {
  const points2d = result && result.landmarks && result.landmarks[0];
  const points3d = result && result.worldLandmarks && result.worldLandmarks[0];
  if (!points2d || !points3d) return null;
  return { points2d, points3d };
}

/** 세 점 a-b-c에서 b의 각도(도). 계산할 수 없으면 null. */
export function jointAngle(a, b, c) {
  const v1 = [a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0)];
  const v2 = [c.x - b.x, c.y - b.y, (c.z ?? 0) - (b.z ?? 0)];
  const dot = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
  const n = Math.hypot(...v1) * Math.hypot(...v2);
  if (!n) return null;
  return (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
}

/** 관절들이 모두 보이는지 (2D 가시성 기준) */
export function visible(pose, indices, minVisibility = 0.5) {
  return indices.every((i) => (pose.points2d[i]?.visibility ?? 0) >= minVisibility);
}

/**
 * 무릎 안쪽 각도(3D, 도). 엉덩이·무릎·발목이 보이는 다리만 쓰고, 두 다리가 다 보이면 평균.
 * 선 자세 약 170~180°, 허벅지가 바닥과 평행하면 약 60~70°.
 */
export function kneeAngle(pose, { minVisibility = 0.5 } = {}) {
  if (!pose) return null;
  const vals = [];
  for (const leg of LEGS) {
    if (!visible(pose, [leg.hip, leg.knee, leg.ankle], minVisibility)) continue;
    const a = jointAngle(pose.points3d[leg.hip], pose.points3d[leg.knee], pose.points3d[leg.ankle]);
    if (a !== null) vals.push(a);
  }
  return vals.length ? vals.reduce((p, q) => p + q, 0) / vals.length : null;
}

/**
 * 각도 하나로 반복 횟수를 세는 범용 카운터.
 * measure(pose)가 돌려주는 각도가 downDeg 아래로 내려갔다가 upDeg 위로 돌아오면 반복 1회가 끝난다.
 * 그 사이 가장 작은 각도가 targetDeg 이하면 rep, 아니면 partial(얕은 반복)이다.
 *
 * update(pose)는 { events, state }를 돌려준다. events:
 *   { type: "rep", reps, minDeg }          목표 깊이까지 간 반복
 *   { type: "partial", partialReps, minDeg, targetDeg }  덜 간 반복
 *   { type: "lost" }                       관절이 안 보이게 됨
 *   { type: "found" }                      다시 보이게 됨
 */
export function createRepCounter({
  measure,
  downDeg,
  upDeg,
  targetDeg,
  jumpDeg = 45,      // 한 프레임에 이만큼 바뀌면 튄 프레임으로 보고 버린다
  jumpFrames = 4,    // 튄 값이 이만큼 이어지면 실제 움직임으로 받아들인다
  smoothing = 0.4,   // 새 값의 비중 (지수 평균)
} = {}) {
  if (typeof measure !== "function") throw new TypeError("measure(pose) 함수가 필요합니다");
  const state = {
    reps: 0, partialReps: 0, rejectedFrames: 0,
    phase: "up", angleDeg: null, depthDeg: null, targetDeg, visible: false,
  };
  let jumpRun = 0;
  let minDeg = 180;

  function update(pose) {
    const events = [];
    const raw = pose ? measure(pose) : null;
    if (raw === null || raw === undefined) {
      if (state.visible) events.push({ type: "lost" });
      state.visible = false;
      state.angleDeg = null;
      return { events, state };
    }
    if (state.angleDeg !== null && Math.abs(raw - state.angleDeg) > jumpDeg && jumpRun < jumpFrames) {
      jumpRun += 1;
      state.rejectedFrames += 1;
      return { events, state };
    }
    jumpRun = 0;
    if (!state.visible) events.push({ type: "found" });
    state.visible = true;
    state.angleDeg = state.angleDeg === null ? raw : state.angleDeg * (1 - smoothing) + raw * smoothing;

    if (state.phase === "up" && state.angleDeg < downDeg) {
      state.phase = "down";
      minDeg = state.angleDeg;
      state.depthDeg = minDeg;
    } else if (state.phase === "down") {
      minDeg = Math.min(minDeg, state.angleDeg);
      state.depthDeg = minDeg;
      if (state.angleDeg > upDeg) {
        state.phase = "up";
        if (minDeg <= state.targetDeg) {
          state.reps += 1;
          events.push({ type: "rep", reps: state.reps, minDeg });
        } else {
          state.partialReps += 1;
          events.push({ type: "partial", partialReps: state.partialReps, minDeg, targetDeg: state.targetDeg });
        }
      }
    }
    return { events, state };
  }

  function reset() {
    Object.assign(state, { reps: 0, partialReps: 0, rejectedFrames: 0, phase: "up", depthDeg: null });
    jumpRun = 0;
    minDeg = 180;
  }

  function setTarget(deg) { state.targetDeg = deg; }

  return { update, reset, setTarget, state };
}

/**
 * 스쿼트 카운터: 무릎 각도 기준.
 * targetDeg 기본 100° (하프 스쿼트). 얕게 120°, 허벅지 평행 70° 안팎.
 */
export function createSquatCounter({ targetDeg = 100, minVisibility = 0.5, ...rest } = {}) {
  return createRepCounter({
    measure: (pose) => kneeAngle(pose, { minVisibility }),
    downDeg: 140,
    upDeg: 160,
    targetDeg,
    ...rest,
  });
}
