export function formatTime(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function formatStrikeRate(runs, balls) {
  if (!balls || balls <= 0) return "0.0";
  return ((runs / balls) * 100).toFixed(1);
}

export function describeBallOutcome(ball) {
  if (ball.isWicket) {
    const kind = ball.wicketType ? ball.wicketType.replace("_", " ") : "out";
    return `WICKET (${kind}) · ${ball.batterName}`;
  }
  if (ball.extraType === "wide") {
    return `Wide ball · +${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"}`;
  }
  if (ball.extraType === "no_ball") {
    return ball.runsOffBat > 0
      ? `No ball + ${ball.runsOffBat} off the bat`
      : `No ball · +${ball.totalRuns} extra`;
  }
  if (ball.runsOffBat === 6) return `SIX · ${ball.batterName}`;
  if (ball.runsOffBat === 4) return `FOUR · ${ball.batterName}`;
  if (ball.runsOffBat === 0) return `Dot ball · ${ball.bowlerName} to ${ball.batterName}`;
  return `${ball.runsOffBat} run${ball.runsOffBat === 1 ? "" : "s"} · ${ball.batterName}`;
}

export function getEventChipStyle(eventCode) {
  const code = String(eventCode || "").toUpperCase();
  if (code === "W") {
    return "bg-pavilion-crimson text-white border-pavilion-crimson";
  }
  if (code === "6") {
    return "bg-pavilion-amber text-pavilion-base border-pavilion-amber font-bold";
  }
  if (code === "4") {
    return "bg-pavilion-emerald text-pavilion-base border-pavilion-emerald font-bold";
  }
  if (code.startsWith("WD") || code.startsWith("NB")) {
    return "bg-pavilion-elevated text-pavilion-amber border-pavilion-amber/50";
  }
  if (code === "0") {
    return "bg-pavilion-base text-pavilion-muted border-pavilion-border";
  }
  return "bg-pavilion-elevated text-pavilion-chalk border-pavilion-border";
}
