(() => {
  const canvas = document.getElementById("biomech-canvas");
  const forceSignal = document.querySelector('[data-signal="force"]');
  const angleSignal = document.querySelector('[data-signal="angle"]');

  if (!canvas || !forceSignal || !angleSignal) {
    return;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  const state = {
    time: 0,
    force: 0,
    angle: 0
  };

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function drawJoint(point, color = "#10a6a0", radius = 6) {
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.fill();
  ctx.shadowBlur = 0;
}

function drawSegment(a, b, color = "#243142", width = 8) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.stroke();
}

function drawCamera(x, y, label) {
  ctx.fillStyle = "#1f2933";
  ctx.strokeStyle = "rgba(15, 23, 32, 0.18)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, 60, 34, 6);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x + 47, y + 17, 8, 0, Math.PI * 2);
  ctx.fillStyle = "#74f4df";
  ctx.fill();

  ctx.font = "700 11px Inter, sans-serif";
  ctx.fillStyle = "rgba(15, 23, 32, 0.62)";
  ctx.fillText(label, x, y + 52);
}

function drawWave(x, y, width, height, color, phase) {
  ctx.beginPath();
  for (let i = 0; i <= width; i += 4) {
    const t = i / width;
    const py = y + height / 2 + Math.sin(t * Math.PI * 4 + phase) * (height / 2 - 4);
    if (i === 0) {
      ctx.moveTo(x + i, py);
    } else {
      ctx.lineTo(x + i, py);
    }
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, value) {
  if (edge0 === edge1) {
    return value >= edge1 ? 1 : 0;
  }
  const x = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return x * x * (3 - 2 * x);
}

function piecewiseProfile(percent, points) {
  if (percent <= points[0][0]) {
    return points[0][1];
  }

  for (let index = 0; index < points.length - 1; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];

    if (percent <= x1) {
      const u = smoothstep(x0, x1, percent);
      return y0 + (y1 - y0) * u;
    }
  }

  return points[points.length - 1][1];
}

// Gait profiles ported from the supplied Python simulator's D-mode curves.
function gaitJointAngles(phaseValue) {
  const percent = ((phaseValue % 1) + 1) % 1 * 100;
  const hip = piecewiseProfile(percent, [
    [0, 32],
    [12, 24],
    [31, 1],
    [48, -9],
    [62, 3],
    [75, 28],
    [87, 35],
    [100, 32]
  ]);
  const knee = piecewiseProfile(percent, [
    [0, 2],
    [12, 13],
    [18, 17],
    [31, 9],
    [50, 8],
    [62, 33],
    [75, 60],
    [87, 36],
    [100, 3]
  ]);
  const ankle = piecewiseProfile(percent, [
    [0, -5.8],
    [5, -6.3],
    [9, -9],
    [16, -10.8],
    [28, -9.9],
    [40, -4.5],
    [47, 5.8],
    [50, 8.6],
    [54, 5.8],
    [58, 6.3],
    [62, 5.4],
    [66, 0],
    [69, -10.8],
    [73, -9],
    [78, -5.4],
    [84, -2.3],
    [90, 0],
    [95, 0.9],
    [100, 2.3]
  ]);

  return { ankle, knee, hip };
}

function gaitGrf(phaseValue) {
  const gaitPhase = ((phaseValue % 1) + 1) % 1;
  const stanceFraction = 0.62;

  if (gaitPhase > stanceFraction) {
    return { fy: 0, fx: 0, fz: 0 };
  }

  const stanceT = gaitPhase / stanceFraction;
  const angles = gaitJointAngles(gaitPhase);
  const contact = Math.max(0, Math.sin(Math.PI * stanceT));
  const heelToe = Math.sin(2 * Math.PI * stanceT) ** 2;
  const postureLoad = 1 + 0.0025 * Math.max(0, angles.knee - 12) + 0.0015 * Math.max(0, angles.hip - 18);

  const fy = postureLoad * (0.92 * contact ** 0.7 + 0.24 * heelToe * contact);
  const fx = 0.25 * Math.sin(Math.PI * (stanceT - 0.5)) * contact ** 0.78 + 0.018 * (angles.ankle / 20) * contact;
  const fz = 0.055 * Math.sin(4 * Math.PI * stanceT + 0.45) * contact ** 0.9;

  return { fy, fx, fz };
}

function makeTrace(sampleCount, phaseOffset, resolver) {
  return Array.from({ length: sampleCount }, (_, index) => {
    const t = index / (sampleCount - 1);
    return { t, value: resolver((t + phaseOffset) % 1) };
  });
}

function drawPanel(x, y, width, height, title, yMin, yMax, traces, cursorPhase) {
  ctx.save();
  ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
  ctx.strokeStyle = "rgba(15, 23, 32, 0.13)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 8);
  ctx.fill();
  ctx.stroke();

  const padLeft = 34;
  const padRight = 12;
  const padTop = 25;
  const padBottom = 22;
  const plotX = x + padLeft;
  const plotY = y + padTop;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  ctx.font = "800 12px Inter, sans-serif";
  ctx.fillStyle = "#243142";
  ctx.fillText(title, x + 12, y + 16);

  ctx.strokeStyle = "rgba(15, 23, 32, 0.1)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const gx = plotX + (plotW * i) / 4;
    const gy = plotY + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(gx, plotY);
    ctx.lineTo(gx, plotY + plotH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();
  }

  const toY = (value) => plotY + plotH - ((clamp(value, yMin, yMax) - yMin) / (yMax - yMin)) * plotH;

  ctx.strokeStyle = "rgba(15, 23, 32, 0.42)";
  ctx.beginPath();
  ctx.moveTo(plotX, plotY + plotH);
  ctx.lineTo(plotX + plotW, plotY + plotH);
  ctx.moveTo(plotX, plotY);
  ctx.lineTo(plotX, plotY + plotH);
  ctx.stroke();

  traces.forEach((trace) => {
    if (trace.dash) {
      ctx.setLineDash(trace.dash);
    } else {
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = trace.color;
    ctx.lineWidth = trace.width || 2;
    ctx.beginPath();
    trace.points.forEach((point, index) => {
      const px = plotX + point.t * plotW;
      const py = toY(point.value);
      if (index === 0) {
        ctx.moveTo(px, py);
      } else {
        ctx.lineTo(px, py);
      }
    });
    ctx.stroke();
  });
  ctx.setLineDash([]);

  const cursorX = plotX + (((cursorPhase % 1) + 1) % 1) * plotW;
  ctx.strokeStyle = "rgba(245, 165, 36, 0.86)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cursorX, plotY);
  ctx.lineTo(cursorX, plotY + plotH);
  ctx.stroke();

  const legendTraces = traces.filter((trace) => trace.legend !== false).slice(0, 3);
  let legendX = x + 12;
  const legendY = y + height - 8;
  legendTraces.forEach((trace) => {
    ctx.strokeStyle = trace.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(legendX, legendY - 5);
    ctx.lineTo(legendX + 18, legendY - 5);
    ctx.stroke();
    ctx.fillStyle = "rgba(15, 23, 32, 0.72)";
    ctx.font = "700 9px Inter, sans-serif";
    ctx.fillText(trace.label, legendX + 22, legendY - 2);
    legendX += 68;
  });
  ctx.restore();
}

function swingTransferProgress(swingT) {
  const x = clamp(swingT, 0, 1);
  return 0.62 * x + 0.38 * smoothstep(0, 1, x);
}

function twoSegmentLimb(root, upperLength, lowerLength, angle, jointBend) {
  const joint = {
    x: root.x + upperLength * Math.cos(angle),
    y: root.y + upperLength * Math.sin(angle)
  };
  const end = {
    x: joint.x + lowerLength * Math.cos(angle + jointBend),
    y: joint.y + lowerLength * Math.sin(angle + jointBend)
  };

  return { root, joint, end };
}

function simulatorLegPoints(hipPoint, gaitPhase, side, layout) {
  const t = ((gaitPhase % 1) + 1) % 1;
  const angles = gaitJointAngles(t);
  const x0 = hipPoint.x;
  const y0 = hipPoint.y;
  const thighLength = 46 * layout.scale;
  const shankLength = 45 * layout.scale;
  const footLength = 18 * layout.scale;
  const beltWidth = layout.beltRight - layout.beltLeft;

  function groundAt(x) {
    const clippedX = clamp(x, layout.beltLeft, layout.beltRight);
    return layout.beltYLeft + ((clippedX - layout.beltLeft) * (layout.beltYRight - layout.beltYLeft)) / beltWidth;
  }

  function solveKnee(targetAnkle, desiredKnee) {
    let dx = targetAnkle.x - x0;
    let dy = targetAnkle.y - y0;
    const rawDistance = Math.max(1, Math.hypot(dx, dy));
    const distance = Math.min(rawDistance, thighLength + shankLength - 1);
    const ux = dx / rawDistance;
    const uy = dy / rawDistance;
    const ankle =
      rawDistance > distance
        ? { x: x0 + ux * distance, y: y0 + uy * distance }
        : targetAnkle;
    dx = ankle.x - x0;
    dy = ankle.y - y0;
    const adjustedDistance = Math.max(1, Math.hypot(dx, dy));
    const aux = dx / adjustedDistance;
    const auy = dy / adjustedDistance;
    const along =
      (thighLength * thighLength - shankLength * shankLength + adjustedDistance * adjustedDistance) /
      (2 * adjustedDistance);
    const heightFromLine = Math.sqrt(Math.max(0, thighLength * thighLength - along * along));
    const base = { x: x0 + aux * along, y: y0 + auy * along };
    const perpendicular = { x: -auy, y: aux };
    const kneeA = {
      x: base.x + perpendicular.x * heightFromLine,
      y: base.y + perpendicular.y * heightFromLine
    };
    const kneeB = {
      x: base.x - perpendicular.x * heightFromLine,
      y: base.y - perpendicular.y * heightFromLine
    };

    function score(knee) {
      const distanceScore = Math.hypot(knee.x - desiredKnee.x, knee.y - desiredKnee.y);
      const belowAnklePenalty = Math.max(0, knee.y - ankle.y + 8 * layout.scale) * 3;
      const overcrossPenalty = Math.max(0, knee.x - Math.max(x0, ankle.x) - 26 * layout.scale) * 2;
      const backflipPenalty = Math.max(0, Math.min(x0, ankle.x) - knee.x - 24 * layout.scale) * 2;
      const thighAngle = Math.atan2(knee.y - y0, knee.x - x0);
      const shankAngle = Math.atan2(ankle.y - knee.y, ankle.x - knee.x);
      const bend = ((((shankAngle - thighAngle) * 180) / Math.PI + 180 + 360) % 360) - 180;
      const hyperextensionPenalty = Math.max(0, 6 - bend) * 6;
      const overflexPenalty = Math.max(0, bend - 105) * 2;
      let swingForwardPenalty = 0;

      if (t > layout.stanceFraction) {
        const swingT = (t - layout.stanceFraction) / (1 - layout.stanceFraction);
        const requiredX = x0 - 10 * layout.scale + 32 * layout.scale * swingTransferProgress(swingT);
        swingForwardPenalty = Math.max(0, requiredX - knee.x) * 5;
      }

      return distanceScore + belowAnklePenalty + overcrossPenalty + backflipPenalty + hyperextensionPenalty + overflexPenalty + swingForwardPenalty;
    }

    return score(kneeA) <= score(kneeB) ? { knee: kneeA, ankle } : { knee: kneeB, ankle };
  }

  const gaitSwing = Math.sin(2 * Math.PI * t);
  const hipTheta = ((92 - angles.hip * 0.72 - 18 * layout.stepGain * gaitSwing) * Math.PI) / 180;
  const referenceKnee = {
    x: x0 + thighLength * Math.cos(hipTheta),
    y: y0 + thighLength * Math.sin(hipTheta)
  };

  let ankle;
  let desiredKnee;
  let footAngle;

  if (t <= layout.stanceFraction) {
    const stanceT = t / layout.stanceFraction;
    const stanceTravel = (beltWidth - 38 * layout.scale) * layout.stepGain;
    const footX = layout.beltRight - 17 * layout.scale - stanceTravel * stanceT;
    const forefootRoll = smoothstep(0.65, 1, stanceT);
    footAngle = layout.beltAngle + ((-2 + 5 * forefootRoll) * Math.PI) / 180;
    ankle = { x: footX, y: groundAt(footX) - 2 * layout.scale };
    desiredKnee = referenceKnee;
  } else {
    const swingT = (t - layout.stanceFraction) / (1 - layout.stanceFraction);
    const transfer = swingTransferProgress(swingT);
    const swingTravel = (beltWidth - 34 * layout.scale) * layout.stepGain;
    const footX = layout.beltLeft + 14 * layout.scale + swingTravel * transfer;
    const swingLift = 16 * layout.scale * Math.sin(Math.PI * swingT);
    footAngle = layout.beltAngle + ((10 - 16 * swingT) * Math.PI) / 180;
    ankle = { x: footX, y: groundAt(footX) - 5 * layout.scale - swingLift };
    const swingFlex = Math.sin(Math.PI * swingT);
    desiredKnee = {
      x: x0 - 6 * layout.scale + 38 * layout.scale * swingFlex + 36 * layout.scale * transfer,
      y: y0 + 45 * layout.scale - 13 * layout.scale * swingFlex - 3 * layout.scale * transfer
    };
  }

  const solved = solveKnee(ankle, desiredKnee);
  const toe = {
    x: solved.ankle.x + footLength * Math.cos(footAngle),
    y: solved.ankle.y + footLength * Math.sin(footAngle)
  };

  return { hip: hipPoint, knee: solved.knee, ankle: solved.ankle, toe, phase: t, side };
}

function drawSimulatorLimb(limb, color, width) {
  ctx.beginPath();
  ctx.moveTo(limb.root.x, limb.root.y);
  ctx.lineTo(limb.joint.x, limb.joint.y);
  ctx.lineTo(limb.end.x, limb.end.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();

  [limb.root, limb.joint, limb.end].forEach((point) => {
    drawJoint(point, color, 4.2);
    ctx.beginPath();
    ctx.arc(point.x, point.y, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  });
}

function drawSimulatorLeg(leg, color, width) {
  drawSimulatorLimb({ root: leg.hip, joint: leg.knee, end: leg.ankle }, color, width);
  drawSegment(leg.ankle, leg.toe, color, Math.max(3, width - 1));

  const dx = leg.toe.x - leg.ankle.x;
  const dy = leg.toe.y - leg.ankle.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / length;
  const uy = dy / length;
  const nx = -uy;
  const ny = ux;

  for (let index = 0; index < 5; index += 1) {
    const offset = (index - 2) * 2.2;
    const radius = index === 2 ? 2.2 : 1.8;
    const point = {
      x: leg.toe.x - 0.7 * ux + nx * offset,
      y: leg.toe.y - 0.7 * uy + ny * offset
    };
    drawJoint(point, color, radius);
  }
}

function drawBiomechanics() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  state.time += 0.026;

  ctx.clearRect(0, 0, width, height);

  const graphTop = height * 0.6;
  const graphHeight = Math.max(136, height - graphTop - 18);
  const simulatorScale = clamp(Math.min(width / 760, graphTop / 360) * 1.55, 0.68, 1.6);
  const gaitCycle = ((state.time * 0.55) % 1 + 1) % 1;
  const leftPhase = gaitCycle;
  const rightPhase = (gaitCycle + 0.5) % 1;
  const cycleRadians = Math.PI * 2 * gaitCycle;
  const centerX = width * 0.52;
  const footY = graphTop - 38 * simulatorScale;
  const centerY = footY - 91 * simulatorScale;
  const trunkColor = "#242424";
  const leftColor = "#1479df";
  const rightColor = "#ff3b3f";
  const leftGrf = gaitGrf(leftPhase);
  const rightGrf = gaitGrf(rightPhase);
  const rightAngles = gaitJointAngles(rightPhase);

  const belt = {
    scale: simulatorScale,
    stanceFraction: 0.62,
    stepGain: 1.1,
    beltLeft: centerX - 62 * simulatorScale,
    beltRight: centerX + 68 * simulatorScale,
    beltYLeft: footY,
    beltYRight: footY,
    beltAngle: 0
  };
  const pelvis = { x: centerX, y: centerY + 3 * simulatorScale };
  const neck = { x: pelvis.x, y: centerY - 51 * simulatorScale };
  const head = { x: pelvis.x, y: centerY - 72 * simulatorScale };
  const pelvisDrop = 2.5 * simulatorScale * Math.sin(Math.PI * 2 * gaitCycle + 0.85);
  const leftShoulder = { x: neck.x + 1 * simulatorScale, y: neck.y + 9 * simulatorScale };
  const rightShoulder = { x: neck.x + 4 * simulatorScale, y: neck.y + 10 * simulatorScale };
  const leftHip = { x: pelvis.x + 1 * simulatorScale, y: pelvis.y - 0.35 * pelvisDrop };
  const rightHip = { x: pelvis.x + 4 * simulatorScale, y: pelvis.y + 1 * simulatorScale + 0.35 * pelvisDrop };
  const armSwing = 24 * Math.sin(cycleRadians);
  const leftArm = twoSegmentLimb(
    leftShoulder,
    31 * simulatorScale,
    28 * simulatorScale,
    ((92 + armSwing) * Math.PI) / 180,
    (-38 * Math.PI) / 180
  );
  const rightArm = twoSegmentLimb(
    rightShoulder,
    31 * simulatorScale,
    28 * simulatorScale,
    ((92 - armSwing) * Math.PI) / 180,
    (-38 * Math.PI) / 180
  );
  const leftLeg = simulatorLegPoints(leftHip, leftPhase, -1, belt);
  const rightLeg = simulatorLegPoints(rightHip, rightPhase, 1, belt);

  state.force = Math.max(leftGrf.fy, rightGrf.fy) * 686.7;
  state.angle = rightAngles.knee;

  forceSignal.textContent = `${state.force.toFixed(1)} N`;
  angleSignal.textContent = `${state.angle.toFixed(1)} deg`;

  ctx.fillStyle = "rgba(16, 166, 160, 0.09)";
  ctx.fillRect(belt.beltLeft - 46 * simulatorScale, footY + 8 * simulatorScale, (belt.beltRight - belt.beltLeft) + 92 * simulatorScale, 25 * simulatorScale);
  ctx.fillStyle = "rgba(245, 165, 36, 0.18)";
  ctx.fillRect(centerX - 4 * simulatorScale, footY + 8 * simulatorScale, 76 * simulatorScale, 25 * simulatorScale);
  ctx.fillStyle = "#243142";
  ctx.font = "800 12px Inter, sans-serif";
  ctx.fillText("Force plate array", belt.beltLeft - 34 * simulatorScale, footY + 27 * simulatorScale);

  drawCamera(width * 0.12, height * 0.16, "markerless");
  drawCamera(width * 0.76, height * 0.2, "mocap");

  ctx.strokeStyle = "rgba(16, 166, 160, 0.18)";
  ctx.lineWidth = 1;
  [head, pelvis, leftLeg.ankle, rightLeg.ankle].forEach((point) => {
    ctx.beginPath();
    ctx.moveTo(width * 0.15, height * 0.22);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(width * 0.8, height * 0.25);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  });

  ctx.strokeStyle = "#2f2f2f";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(belt.beltLeft, belt.beltYLeft);
  ctx.lineTo(belt.beltRight, belt.beltYRight);
  ctx.stroke();
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = "#8a8a8a";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(belt.beltLeft + 7 * simulatorScale, belt.beltYLeft + 8 * simulatorScale);
  ctx.lineTo(belt.beltRight - 10 * simulatorScale, belt.beltYRight + 8 * simulatorScale);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "#eef6ff";
  ctx.strokeStyle = "#4d79b9";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(centerX - 78 * simulatorScale, centerY - 108 * simulatorScale, 56 * simulatorScale, 22 * simulatorScale, 4);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = "#4d79b9";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(centerX - 22 * simulatorScale, centerY - 97 * simulatorScale);
  ctx.lineTo(head.x + 18 * simulatorScale, head.y - 3 * simulatorScale);
  ctx.stroke();
  ctx.fillStyle = "#244c84";
  ctx.font = "800 10px Inter, sans-serif";
  ctx.fillText("VR", centerX - 58 * simulatorScale, centerY - 100 * simulatorScale);

  drawSimulatorLimb(rightArm, rightColor, 4 * simulatorScale);
  drawSimulatorLeg(rightLeg, rightColor, 5 * simulatorScale);

  drawSegment({ x: pelvis.x - 12 * simulatorScale, y: leftHip.y }, { x: pelvis.x + 15 * simulatorScale, y: rightHip.y }, trunkColor, 4 * simulatorScale);
  drawSegment(neck, pelvis, trunkColor, 5 * simulatorScale);
  drawJoint({ x: neck.x, y: neck.y + 10 * simulatorScale }, trunkColor, 5 * simulatorScale);
  drawJoint(pelvis, trunkColor, 6 * simulatorScale);

  drawSimulatorLimb(leftArm, leftColor, 4 * simulatorScale);
  drawSimulatorLeg(leftLeg, leftColor, 5 * simulatorScale);

  ctx.beginPath();
  ctx.arc(head.x, head.y, 15 * simulatorScale, 0, Math.PI * 2);
  ctx.fillStyle = "#f2d8c9";
  ctx.strokeStyle = trunkColor;
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#20262e";
  ctx.strokeStyle = "#1a1a1a";
  ctx.lineWidth = 1.2;
  ctx.fillRect(head.x - 8 * simulatorScale, head.y - 9 * simulatorScale, 28 * simulatorScale, 14 * simulatorScale);
  ctx.strokeRect(head.x - 8 * simulatorScale, head.y - 9 * simulatorScale, 28 * simulatorScale, 14 * simulatorScale);
  ctx.strokeStyle = "#20262e";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(head.x - 17 * simulatorScale, head.y - 2 * simulatorScale);
  ctx.lineTo(head.x - 8 * simulatorScale, head.y - 2 * simulatorScale);
  ctx.stroke();
  drawJoint({ x: head.x + 12 * simulatorScale, y: head.y - 1 * simulatorScale }, "#82cfff", 2.4 * simulatorScale);

  const rightKneeState = gaitJointAngles((rightPhase + 0.015) % 1).knee - rightAngles.knee >= 0 ? "F" : "E";
  ctx.strokeStyle = rightColor;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(rightLeg.knee.x, rightLeg.knee.y, 13 * simulatorScale, 0.1, Math.PI * 1.45);
  ctx.stroke();
  ctx.font = "800 9px Inter, sans-serif";
  ctx.fillStyle = rightColor;
  ctx.fillText(`K-${rightKneeState}`, rightLeg.knee.x + 15 * simulatorScale, rightLeg.knee.y + 2 * simulatorScale);

  const plotGap = 16;
  const plotWidth = (width - 52 - plotGap) / 2;
  const plotY = graphTop;
  const sampleCount = 90;
  drawPanel(
    18,
    plotY,
    plotWidth,
    graphHeight,
    "Force graph: Fy solid, Fx dash, Fz dot",
    -0.35,
    1.35,
    [
      {
        label: "L Fy",
        color: "#1479df",
        width: 2.7,
        points: makeTrace(sampleCount, 0, (t) => gaitGrf(t).fy)
      },
      {
        label: "R Fy",
        color: "#ff3b3f",
        width: 2.7,
        points: makeTrace(sampleCount, 0.5, (t) => gaitGrf(t).fy)
      },
      {
        label: "L Fx",
        color: "#1479df",
        width: 1.7,
        dash: [6, 4],
        legend: false,
        points: makeTrace(sampleCount, 0, (t) => gaitGrf(t).fx)
      },
      {
        label: "R Fx",
        color: "#ff3b3f",
        width: 1.7,
        dash: [6, 4],
        legend: false,
        points: makeTrace(sampleCount, 0.5, (t) => gaitGrf(t).fx)
      },
      {
        label: "L Fz",
        color: "#1479df",
        width: 1.5,
        dash: [2, 4],
        legend: false,
        points: makeTrace(sampleCount, 0, (t) => gaitGrf(t).fz)
      },
      {
        label: "R Fz",
        color: "#ff3b3f",
        width: 1.5,
        dash: [2, 4],
        legend: false,
        points: makeTrace(sampleCount, 0.5, (t) => gaitGrf(t).fz)
      }
    ],
    gaitCycle
  );
  drawPanel(
    18 + plotWidth + plotGap,
    plotY,
    plotWidth,
    graphHeight,
    "Joint angle graph: Hip solid, Knee dash, Ankle dot",
    -30,
    75,
    [
      {
        label: "L Hip",
        color: "#1479df",
        width: 2.4,
        points: makeTrace(sampleCount, 0, (t) => gaitJointAngles(t).hip)
      },
      {
        label: "L Knee",
        color: "#1479df",
        width: 2.4,
        dash: [12, 6],
        points: makeTrace(sampleCount, 0, (t) => gaitJointAngles(t).knee)
      },
      {
        label: "L Ankle",
        color: "#1479df",
        width: 2.1,
        dash: [3, 5],
        points: makeTrace(sampleCount, 0, (t) => gaitJointAngles(t).ankle)
      },
      {
        label: "R Hip",
        color: "#ff3b3f",
        width: 2.4,
        points: makeTrace(sampleCount, 0.5, (t) => gaitJointAngles(t).hip)
      },
      {
        label: "R Knee",
        color: "#ff3b3f",
        width: 2.4,
        dash: [6, 4],
        points: makeTrace(sampleCount, 0.5, (t) => gaitJointAngles(t).knee)
      },
      {
        label: "R Ankle",
        color: "#ff3b3f",
        width: 2.1,
        dash: [2, 4],
        points: makeTrace(sampleCount, 0.5, (t) => gaitJointAngles(t).ankle)
      }
    ],
    gaitCycle
  );

  requestAnimationFrame(drawBiomechanics);
}

  window.addEventListener("resize", resizeCanvas);
  resizeCanvas();
  drawBiomechanics();
})();