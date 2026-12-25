/* ==========================================================================
   Vent-Steam Micrometer - Core Engine & Platformer
   ========================================================================== */

(() => {
  "use strict";

  const LOGICAL_WIDTH = 960;
  const LOGICAL_HEIGHT = 540;
  const FIXED_DT = 1 / 60;
  const MAX_FRAME_DT = 0.05;

  const GameStateType = Object.freeze({
    MENU: "MENU",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    LEVEL_COMPLETE: "LEVEL_COMPLETE",
    GAME_OVER: "GAME_OVER",
    VICTORY: "VICTORY",
  });

  /* ------------------------------------------------------------------------
     Lightweight Web Audio Sound Manager
     ------------------------------------------------------------------------ */
  class SoundManager {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    toggle() {
      this.enabled = !this.enabled;
      if (this.enabled) this.playTone(520, 0.08, "triangle", 0.08);
      return this.enabled;
    }

    playTone(freq, duration = 0.1, type = "sine", gainVal = 0.08, endFreq = null) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    }

    playClick() {
      this.playTone(620, 0.06, "triangle", 0.07, 420);
    }

    playJump() {
      this.playTone(210, 0.13, "sine", 0.08, 430);
    }

    playDial() {
      this.playTone(740, 0.1, "triangle", 0.09, 1080);
    }

    playHazard() {
      this.playTone(170, 0.28, "sawtooth", 0.09, 55);
    }

    playComplete() {
      this.playTone(440, 0.12, "triangle", 0.09);
      setTimeout(() => this.playTone(660, 0.16, "triangle", 0.09), 90);
      setTimeout(() => this.playTone(880, 0.24, "triangle", 0.09), 180);
    }

    playWarning() {
      this.playTone(520, 0.12, "sawtooth", 0.06, 680);
      setTimeout(() => this.playTone(520, 0.12, "sawtooth", 0.06, 680), 170);
    }

    playEruption() {
      this.playTone(110, 0.55, "sawtooth", 0.11, 48);
      this.playTone(220, 0.35, "triangle", 0.06, 95);
    }

    playCalibrated() {
      this.playTone(587, 0.1, "triangle", 0.08);
      setTimeout(() => this.playTone(880, 0.18, "triangle", 0.08), 80);
    }
  }

  /* ------------------------------------------------------------------------
     Utility Helpers
     ------------------------------------------------------------------------ */
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function aabbOverlap(a, b) {
    return (
      a.x < b.x + b.w &&
      a.x + a.w > b.x &&
      a.y < b.y + b.h &&
      a.y + a.h > b.y
    );
  }

  /* ------------------------------------------------------------------------
     Centralized Game State Manager
     ------------------------------------------------------------------------ */
  class GameStateManager {
    constructor() {
      this.current = GameStateType.MENU;
      this.levelIndex = 0;
      this.totalLevels = 3;
      this.collectedDials = 0;
      this.totalDials = 0;
      this.totalScoreDials = 0;
      this.attempts = 1;
      this.elapsedTime = 0;
      this.pressurePsi = 0;
      this.frictionMode = "high"; // "high" | "zero"
      this.listeners = new Set();
    }

    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    notify() {
      for (const listener of this.listeners) {
        listener(this);
      }
    }

    setState(nextState) {
      if (this.current === nextState) return;
      this.current = nextState;
      this.notify();
    }

    resetRun() {
      this.levelIndex = 0;
      this.collectedDials = 0;
      this.totalDials = 0;
      this.totalScoreDials = 0;
      this.attempts = 1;
      this.elapsedTime = 0;
      this.pressurePsi = 0;
      this.notify();
    }

    setLevelStats(index, dialCount) {
      this.levelIndex = index;
      this.collectedDials = 0;
      this.totalDials = dialCount;
      this.pressurePsi = 0;
      this.notify();
    }
  }

  /* ------------------------------------------------------------------------
     Input Handler
     ------------------------------------------------------------------------ */
  class InputHandler {
    constructor() {
      this.keys = new Set();
      this.justPressed = new Set();
      this.touch = { left: false, right: false, jump: false };

      this.onKeyDown = (e) => {
        const code = e.code;
        if (
          code === "ArrowUp" ||
          code === "ArrowDown" ||
          code === "ArrowLeft" ||
          code === "ArrowRight" ||
          code === "Space"
        ) {
          e.preventDefault();
        }
        if (!this.keys.has(code)) {
          this.justPressed.add(code);
        }
        this.keys.add(code);
      };

      this.onKeyUp = (e) => {
        this.keys.delete(e.code);
      };

      window.addEventListener("keydown", this.onKeyDown, { passive: false });
      window.addEventListener("keyup", this.onKeyUp);
    }

    bindTouchControls(container) {
      if (!container) return;
      const isTouch = window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
      if (isTouch) {
        container.classList.remove("hidden");
      }

      const buttons = container.querySelectorAll("[data-key]");
      buttons.forEach((btn) => {
        const key = btn.getAttribute("data-key");
        const start = (e) => {
          e.preventDefault();
          if (key === "jump" && !this.touch.jump) {
            this.justPressed.add("TouchJump");
          }
          this.touch[key] = true;
          btn.classList.add("active");
        };
        const end = (e) => {
          e.preventDefault();
          this.touch[key] = false;
          btn.classList.remove("active");
        };
        btn.addEventListener("pointerdown", start);
        btn.addEventListener("pointerup", end);
        btn.addEventListener("pointercancel", end);
        btn.addEventListener("pointerleave", end);
      });
    }

    get horizontal() {
      const left =
        this.keys.has("ArrowLeft") || this.keys.has("KeyA") || this.touch.left;
      const right =
        this.keys.has("ArrowRight") || this.keys.has("KeyD") || this.touch.right;
      return (right ? 1 : 0) - (left ? 1 : 0);
    }

    get jumpHeld() {
      return (
        this.keys.has("Space") ||
        this.keys.has("ArrowUp") ||
        this.keys.has("KeyW") ||
        this.touch.jump
      );
    }

    get jumpJustPressed() {
      return (
        this.justPressed.has("Space") ||
        this.justPressed.has("ArrowUp") ||
        this.justPressed.has("KeyW") ||
        this.justPressed.has("TouchJump")
      );
    }

    consumeJustPressed(code) {
      if (this.justPressed.has(code)) {
        this.justPressed.delete(code);
        return true;
      }
      return false;
    }

    endFrame() {
      this.justPressed.clear();
    }
  }

  /* ------------------------------------------------------------------------
     Camera
     ------------------------------------------------------------------------ */
  class Camera {
    constructor(worldWidth, worldHeight) {
      this.x = 0;
      this.y = 0;
      this.worldWidth = worldWidth;
      this.worldHeight = worldHeight;
      this.shakeTime = 0;
      this.shakeStrength = 0;
    }

    setWorldSize(w, h) {
      this.worldWidth = w;
      this.worldHeight = h;
    }

    shake(strength = 6, duration = 0.2) {
      this.shakeStrength = Math.max(this.shakeStrength, strength);
      this.shakeTime = Math.max(this.shakeTime, duration);
    }

    follow(target, dt) {
      const targetX = target.x + target.w * 0.5 - LOGICAL_WIDTH * 0.5;
      const targetY = target.y + target.h * 0.5 - LOGICAL_HEIGHT * 0.5;
      const smooth = 1 - Math.exp(-7 * dt);

      this.x = lerp(this.x, targetX, smooth);
      this.y = lerp(this.y, targetY, smooth);

      const maxX = Math.max(0, this.worldWidth - LOGICAL_WIDTH);
      const maxY = Math.max(0, this.worldHeight - LOGICAL_HEIGHT);
      this.x = clamp(this.x, 0, maxX);
      this.y = clamp(this.y, 0, maxY);

      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - dt);
        if (this.shakeTime === 0) this.shakeStrength = 0;
      }
    }

    get offsetX() {
      if (this.shakeTime <= 0) return -this.x;
      return -this.x + (Math.random() * 2 - 1) * this.shakeStrength;
    }

    get offsetY() {
      if (this.shakeTime <= 0) return -this.y;
      return -this.y + (Math.random() * 2 - 1) * this.shakeStrength;
    }
  }

  /* ------------------------------------------------------------------------
     Particle System
     ------------------------------------------------------------------------ */
  class ParticleSystem {
    constructor() {
      this.particles = [];
    }

    clear() {
      this.particles.length = 0;
    }

    spawn(x, y, vx, vy, size, life, color, grow = 0) {
      this.particles.push({
        x,
        y,
        vx,
        vy,
        size,
        life,
        maxLife: life,
        color,
        grow,
      });
    }

    burst(x, y, count, color, speed = 120) {
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
        const mag = speed * (0.4 + Math.random() * 0.8);
        this.spawn(
          x,
          y,
          Math.cos(angle) * mag,
          Math.sin(angle) * mag,
          3 + Math.random() * 3,
          0.35 + Math.random() * 0.25,
          color,
          2
        );
      }
    }

    update(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.size = Math.max(0.5, p.size + p.grow * dt);
      }
    }

    draw(ctx) {
      for (const p of this.particles) {
        const alpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = alpha * 0.85;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  /* ------------------------------------------------------------------------
     World Entities
     ------------------------------------------------------------------------ */
  class Platform {
    constructor(x, y, w, h, kind = "brass") {
      this.x = x;
      this.y = y;
      this.w = w;
      this.h = h;
      this.kind = kind;
    }

    draw(ctx) {
      const grad = ctx.createLinearGradient(this.x, this.y, this.x, this.y + this.h);
      if (this.kind === "stone") {
        grad.addColorStop(0, "#464d59");
        grad.addColorStop(1, "#2a2f38");
      } else {
        grad.addColorStop(0, "#a87e32");
        grad.addColorStop(0.28, "#7d5b20");
        grad.addColorStop(1, "#3d2c12");
      }
      ctx.fillStyle = grad;
      ctx.fillRect(this.x, this.y, this.w, this.h);

      // Top highlight lip
      ctx.fillStyle = this.kind === "stone" ? "#6c7687" : "#e3b659";
      ctx.fillRect(this.x, this.y, this.w, 4);

      // Border
      ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(this.x + 0.5, this.y + 0.5, this.w - 1, this.h - 1);

      // Rivets on brass girders
      if (this.kind !== "stone" && this.w >= 48) {
        ctx.fillStyle = "rgba(255, 224, 150, 0.45)";
        const step = 36;
        for (let rx = this.x + 12; rx < this.x + this.w - 10; rx += step) {
          ctx.beginPath();
          ctx.arc(rx, this.y + Math.min(12, this.h * 0.55), 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  class SteamVent {
    constructor(x, y, w, height, power = 980, cycle = null) {
      this.x = x;
      this.y = y; // nozzle top Y
      this.w = w;
      this.height = height;
      this.power = power;
      this.cycle = cycle; // optional { on: 2.4, off: 1.4, phase: 0 }
      this.timer = cycle ? cycle.phase || 0 : 0;
      this.active = true;
      this.pressure = 1;
    }

    get plumeRect() {
      return {
        x: this.x + 4,
        y: this.y - this.height,
        w: this.w - 8,
        h: this.height,
      };
    }

    update(dt, particles) {
      if (this.cycle) {
        const total = this.cycle.on + this.cycle.off;
        this.timer = (this.timer + dt) % total;
        this.active = this.timer < this.cycle.on;
        const targetP = this.active ? 1 : 0.12;
        this.pressure = lerp(this.pressure, targetP, 1 - Math.exp(-10 * dt));
      } else {
        this.active = true;
        this.pressure = 1;
      }

      if (this.active && Math.random() < 0.65) {
        const px = this.x + 8 + Math.random() * (this.w - 16);
        particles.spawn(
          px,
          this.y - 4,
          (Math.random() - 0.5) * 28,
          -(180 + Math.random() * 140),
          4 + Math.random() * 6,
          0.45 + Math.random() * 0.35,
          "rgba(216, 241, 245, 0.72)",
          8
        );
      }
    }

    draw(ctx, time) {
      const plume = this.plumeRect;

      // Plume column
      if (this.pressure > 0.2) {
        const grad = ctx.createLinearGradient(0, this.y, 0, plume.y);
        grad.addColorStop(0, `rgba(111, 211, 230, ${0.32 * this.pressure})`);
        grad.addColorStop(0.5, `rgba(216, 241, 245, ${0.18 * this.pressure})`);
        grad.addColorStop(1, "rgba(216, 241, 245, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(plume.x, plume.y, plume.w, plume.h);

        // Moving pressure rings
        ctx.strokeStyle = `rgba(216, 241, 245, ${0.35 * this.pressure})`;
        ctx.lineWidth = 1.5;
        const ringCount = 4;
        for (let i = 0; i < ringCount; i++) {
          const p = ((time * 1.4 + i / ringCount) % 1);
          const ry = this.y - p * this.height;
          ctx.beginPath();
          ctx.moveTo(plume.x + 4, ry);
          ctx.lineTo(plume.x + plume.w - 4, ry);
          ctx.stroke();
        }
      }

      // Nozzle base
      const gradNozzle = ctx.createLinearGradient(this.x, this.y, this.x + this.w, this.y);
      gradNozzle.addColorStop(0, "#5c4215");
      gradNozzle.addColorStop(0.5, "#d9a441");
      gradNozzle.addColorStop(1, "#5c4215");
      ctx.fillStyle = gradNozzle;
      ctx.fillRect(this.x, this.y, this.w, 16);

      ctx.strokeStyle = "#1d1508";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(this.x, this.y, this.w, 16);

      // Indicator LED (cyan = active, amber = pressure buildup, red = cooling)
      const building = this.cycle && !this.active && (this.cycle.on + this.cycle.off - this.timer) < 0.65;
      ctx.fillStyle = this.active ? "#6fd3e6" : building ? "#fbbf24" : "#e85d3f";
      ctx.beginPath();
      ctx.arc(this.x + this.w * 0.5, this.y + 8, building ? 4.2 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Pre-eruption warning glow ring
      if (building) {
        const pulse = 0.4 + Math.sin(time * 28) * 0.35;
        ctx.strokeStyle = `rgba(251, 191, 36, ${pulse})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(this.x + 2, this.y - 2);
        ctx.lineTo(this.x + this.w - 2, this.y - 2);
        ctx.stroke();
      }
    }
  }

  class MicrometerDial {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.r = 13;
      this.collected = false;
      this.bobPhase = Math.random() * Math.PI * 2;
    }

    get rect() {
      return {
        x: this.x - this.r,
        y: this.y - this.r,
        w: this.r * 2,
        h: this.r * 2,
      };
    }

    draw(ctx, time) {
      if (this.collected) return;
      const by = this.y + Math.sin(time * 3.5 + this.bobPhase) * 4;

      ctx.save();
      // Glow
      const glow = ctx.createRadialGradient(this.x, by, 2, this.x, by, 24);
      glow.addColorStop(0, "rgba(242, 201, 107, 0.45)");
      glow.addColorStop(1, "rgba(242, 201, 107, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(this.x, by, 24, 0, Math.PI * 2);
      ctx.fill();

      // Brass ring
      ctx.fillStyle = "#1b2029";
      ctx.strokeStyle = "#f2c96b";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(this.x, by, this.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Needle
      const angle = time * 2.2 + this.bobPhase;
      ctx.strokeStyle = "#6fd3e6";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(this.x, by);
      ctx.lineTo(this.x + Math.cos(angle) * 8, by + Math.sin(angle) * 8);
      ctx.stroke();

      ctx.fillStyle = "#f2c96b";
      ctx.beginPath();
      ctx.arc(this.x, by, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  class Hazard {
    constructor(x, y, w, h) {
      this.x = x;
      this.y = y;
      this.w = w;
      this.h = h;
    }

    draw(ctx, time) {
      const pulse = 0.65 + Math.sin(time * 8) * 0.25;
      ctx.fillStyle = "#4d1a14";
      ctx.fillRect(this.x, this.y, this.w, this.h);

      const spikeW = 16;
      const count = Math.max(1, Math.floor(this.w / spikeW));
      const actualW = this.w / count;
      ctx.fillStyle = `rgba(232, 93, 63, ${pulse})`;
      for (let i = 0; i < count; i++) {
        const sx = this.x + i * actualW;
        ctx.beginPath();
        ctx.moveTo(sx, this.y + this.h);
        ctx.lineTo(sx + actualW * 0.5, this.y);
        ctx.lineTo(sx + actualW, this.y + this.h);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  class GoalValve {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.w = 46;
      this.h = 56;
    }

    draw(ctx, time, unlocked) {
      const cx = this.x + this.w * 0.5;
      const cy = this.y + this.h * 0.5;

      // Pedestal
      ctx.fillStyle = "#3a404c";
      ctx.fillRect(this.x + 12, this.y + 28, this.w - 24, 28);

      // Glow when active
      const glowColor = unlocked
        ? "rgba(111, 211, 230, 0.38)"
        : "rgba(217, 164, 65, 0.2)";
      const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 38);
      glow.addColorStop(0, glowColor);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, 38, 0, Math.PI * 2);
      ctx.fill();

      // Rotating valve wheel
      ctx.save();
      ctx.translate(cx, this.y + 22);
      ctx.rotate(unlocked ? time * 1.4 : 0);
      ctx.strokeStyle = unlocked ? "#6fd3e6" : "#d9a441";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 4; i++) {
        const a = (Math.PI * i) / 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * 18, Math.sin(a) * 18);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     Rolling Marble Entity
     ------------------------------------------------------------------------ */
  class RollingMarble {
    constructor(x, y, radius = 11, vx = 95, patrol = false) {
      this.x = x; // center X
      this.y = y; // center Y
      this.r = radius;
      this.vx = vx;
      this.vy = 0;
      this.angle = 0;
      this.grounded = false;
      this.patrol = patrol; // if true, bounces at platform edges instead of rolling off
      this.state = "airborne"; // "rolling" | "airborne" | "resting"
      this.gravity = 1200;
      this.baseFriction = 28;
    }

    get rect() {
      return {
        x: this.x - this.r,
        y: this.y - this.r,
        w: this.r * 2,
        h: this.r * 2,
      };
    }

    update(dt, platforms, vents, worldWidth, worldHeight, frictionMode = "high") {
      // Gravity
      this.vy += this.gravity * dt;

      // Steam vent updraft interaction
      for (const vent of vents) {
        if (!vent.active) continue;
        if (aabbOverlap(this.rect, vent.plumeRect)) {
          this.vy -= vent.power * 0.65 * vent.pressure * dt;
          this.vy = Math.max(this.vy, -280);
        }
      }

      // Horizontal move
      this.x += this.vx * dt;
      if (this.x - this.r < 0) {
        this.x = this.r;
        this.vx = Math.abs(this.vx) * 0.85;
      } else if (this.x + this.r > worldWidth) {
        this.x = worldWidth - this.r;
        this.vx = -Math.abs(this.vx) * 0.85;
      }

      // Horizontal platform wall collisions
      for (const p of platforms) {
        if (aabbOverlap(this.rect, p)) {
          if (this.vx > 0) {
            this.x = p.x - this.r;
            this.vx = -Math.abs(this.vx) * 0.85;
          } else if (this.vx < 0) {
            this.x = p.x + p.w + this.r;
            this.vx = Math.abs(this.vx) * 0.85;
          }
        }
      }

      // Vertical move & floor landing
      this.y += this.vy * dt;
      this.grounded = false;
      let surfaceKind = "stone";
      for (const p of platforms) {
        if (aabbOverlap(this.rect, p)) {
          if (this.vy >= 0) {
            this.y = p.y - this.r;
            this.vy = Math.abs(this.vy) > 90 ? -this.vy * 0.25 : 0;
            this.grounded = true;
            surfaceKind = p.kind;

            // Keep patrolling marbles on bridges/ledges
            if (this.patrol) {
              if (this.x - this.r <= p.x + 2 && this.vx < 0) {
                this.vx = Math.abs(this.vx);
              } else if (this.x + this.r >= p.x + p.w - 2 && this.vx > 0) {
                this.vx = -Math.abs(this.vx);
              }
            }
          } else if (this.vy < 0) {
            this.y = p.y + p.h + this.r;
            this.vy = 0;
          }
        }
      }

      // Surface friction (high-friction slows marbles naturally; zero-friction preserves momentum)
      if (this.grounded && !this.patrol) {
        if (frictionMode === "high") {
          const dragMult = surfaceKind === "brass" ? 0.5 : surfaceKind === "bridge" ? 1.2 : 1.0;
          const drag = this.baseFriction * dragMult * dt;
          if (Math.abs(this.vx) <= drag) this.vx = 0;
          else this.vx -= Math.sign(this.vx) * drag;
        }
      }

      // Roll angle follows horizontal displacement
      this.angle += (this.vx * dt) / this.r;

      // Movement state tracking
      if (!this.grounded) {
        this.state = "airborne";
      } else if (Math.abs(this.vx) > 6) {
        this.state = "rolling";
      } else {
        this.state = "resting";
      }

      // Reset slightly if marble falls out of bounds
      if (this.y - this.r > worldHeight + 120) {
        this.y = -20;
        this.vy = 0;
      }
    }

    draw(ctx) {
      ctx.save();
      ctx.translate(this.x, this.y);

      // Subtle contact shadow when grounded
      if (this.grounded) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
        ctx.beginPath();
        ctx.ellipse(0, this.r, this.r * 0.9, 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Rotate marble body for rolling animation
      ctx.rotate(this.angle);

      const grad = ctx.createRadialGradient(-this.r * 0.3, -this.r * 0.3, 1, 0, 0, this.r);
      grad.addColorStop(0, "#fff2c2");
      grad.addColorStop(0.45, "#d9a441");
      grad.addColorStop(1, "#5c3c10");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, this.r, 0, Math.PI * 2);
      ctx.fill();

      // Engraved cross band so rolling rotation is clearly visible
      ctx.strokeStyle = "rgba(25, 18, 8, 0.65)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-this.r * 0.75, 0);
      ctx.lineTo(this.r * 0.75, 0);
      ctx.stroke();

      ctx.strokeStyle = "#181208";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, this.r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     Mechanical Micrometer Rig (Adjustable Screw-Thimble -> Bridge Alignment)
     ------------------------------------------------------------------------ */
  class MicrometerRig {
    constructor(x, y, bridge, options = {}) {
      this.x = x; // housing center X
      this.y = y; // housing center Y
      this.r = 26;
      this.bridge = bridge;
      this.baseX = bridge.x;
      this.baseY = bridge.y;
      this.rangeX = options.rangeX !== undefined ? options.rangeX : 40;
      this.rangeY = options.rangeY !== undefined ? options.rangeY : -120;
      this.value = options.initialValue !== undefined ? options.initialValue : 0.25; // 0..1
      this.targetValue = this.value;
      this.targetCalibration = options.targetCalibration !== undefined ? options.targetCalibration : 0.55;
      this.tolerance = options.tolerance !== undefined ? options.tolerance : 0.08;
      this.dragging = false;
      this.dragStartY = 0;
      this.dragStartVal = 0;
    }

    get isCalibrated() {
      return Math.abs(this.value - this.targetCalibration) <= this.tolerance;
    }

    adjust(delta) {
      this.targetValue = clamp(this.targetValue + delta, 0, 1);
    }

    hitTest(worldX, worldY) {
      const dx = worldX - this.x;
      const dy = worldY - this.y;
      return dx * dx + dy * dy <= (this.r + 12) * (this.r + 12);
    }

    update(dt) {
      // Smooth damped screw-thimble motion
      this.value = lerp(this.value, this.targetValue, 1 - Math.exp(-10 * dt));
      if (this.bridge) {
        this.bridge.x = this.baseX + this.rangeX * (this.value - 0.5);
        this.bridge.y = this.baseY + this.rangeY * this.value;
      }
    }

    draw(ctx) {
      const calibrated = this.isCalibrated;
      // Mechanical linkage line to connected bridge
      if (this.bridge) {
        const bx = this.bridge.x + this.bridge.w * 0.5;
        const by = this.bridge.y + this.bridge.h * 0.5;
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = calibrated
          ? "rgba(74, 222, 128, 0.85)"
          : "rgba(242, 201, 107, 0.45)";
        ctx.lineWidth = calibrated ? 2.5 : 2;
        ctx.beginPath();
        ctx.moveTo(this.x, this.y);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Bridge alignment status halo
        if (calibrated) {
          ctx.setLineDash([]);
          ctx.strokeStyle = "rgba(74, 222, 128, 0.65)";
          ctx.lineWidth = 2;
          ctx.strokeRect(this.bridge.x - 2, this.bridge.y - 4, this.bridge.w + 4, this.bridge.h + 6);
        }
        ctx.restore();
      }

      // Outer housing ring
      ctx.save();
      ctx.translate(this.x, this.y);

      // Stand bracket
      ctx.fillStyle = "#5c4215";
      ctx.fillRect(-6, this.r - 4, 12, 22);

      // Knurled thimble drum
      const angle = this.value * Math.PI * 2 * 1.5 - Math.PI * 0.75;
      ctx.fillStyle = "#191e26";
      ctx.strokeStyle = this.dragging ? "#9ef0ff" : "#f2c96b";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, this.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Graduation tick marks
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 1.5 - Math.PI * 0.75;
        ctx.strokeStyle = "rgba(242, 201, 107, 0.55)";
        ctx.lineWidth = i % 2 === 0 ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (this.r - 8), Math.sin(a) * (this.r - 8));
        ctx.lineTo(Math.cos(a) * (this.r - 3), Math.sin(a) * (this.r - 3));
        ctx.stroke();
      }

      // Rotating pointer needle
      ctx.strokeStyle = "#6fd3e6";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * (this.r - 6), Math.sin(angle) * (this.r - 6));
      ctx.stroke();

      ctx.fillStyle = "#f2c96b";
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();

      // Digital/etched micrometer readout
      ctx.fillStyle = calibrated ? "#4ade80" : "#d8f1f5";
      ctx.font = "700 10px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.fillText(
        calibrated
          ? `${(this.value * 10).toFixed(2)}mm ✓`
          : `${(this.value * 10).toFixed(2)}mm`,
        0,
        -this.r - 12
      );
      ctx.fillStyle = calibrated ? "#4ade80" : "rgba(242, 201, 107, 0.85)";
      ctx.font = "700 9px sans-serif";
      ctx.fillText(
        calibrated
          ? "ALIGNED"
          : `TARGET ${(this.targetCalibration * 10).toFixed(1)}mm`,
        0,
        -this.r - 2
      );

      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     Player Entity
     ------------------------------------------------------------------------ */
  class Player {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.w = 26;
      this.h = 34;
      this.vx = 0;
      this.vy = 0;
      this.grounded = false;
      this.facing = 1;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.inSteam = false;
      this.animState = "idle";
      this.animTime = 0;

      // Movement constants
      this.moveSpeed = 290;
      this.accel = 2200;
      this.friction = 1900;
      this.gravity = 1350;
      this.jumpSpeed = 520;
      this.maxFallSpeed = 680;
    }

    reset(x, y) {
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.inSteam = false;
      this.animState = "idle";
      this.animTime = 0;
    }

    update(dt, input, platforms, vents, particles, worldWidth, worldHeight) {
      const move = input.horizontal;
      if (move !== 0) {
        this.facing = move;
        this.vx += move * this.accel * dt;
        this.vx = clamp(this.vx, -this.moveSpeed, this.moveSpeed);
      } else {
        const drag = this.friction * dt;
        if (Math.abs(this.vx) <= drag) this.vx = 0;
        else this.vx -= Math.sign(this.vx) * drag;
      }

      // Coyote & jump buffer
      if (this.grounded) {
        this.coyoteTimer = 0.11;
      } else {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      }

      if (input.jumpJustPressed) {
        this.jumpBufferTimer = 0.12;
      } else {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      }

      if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
        this.vy = -this.jumpSpeed;
        this.grounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        particles.burst(this.x + this.w * 0.5, this.y + this.h, 6, "#d8f1f5", 90);
      }

      // Variable jump height
      if (!input.jumpHeld && this.vy < -180 && !this.inSteam) {
        this.vy += this.gravity * 1.4 * dt;
      }

      // Gravity
      this.vy += this.gravity * dt;

      // Steam vent updraft
      this.inSteam = false;
      let maxPressure = 0;
      for (const vent of vents) {
        if (!vent.active) continue;
        if (aabbOverlap(this, vent.plumeRect)) {
          this.inSteam = true;
          this.vy -= vent.power * vent.pressure * dt;
          this.vy = Math.max(this.vy, -390);
          maxPressure = Math.max(maxPressure, vent.pressure);
        }
      }

      this.vy = clamp(this.vy, -560, this.maxFallSpeed);

      // Horizontal move & collide
      this.x += this.vx * dt;
      this.x = clamp(this.x, 0, worldWidth - this.w);
      for (const p of platforms) {
        if (aabbOverlap(this, p)) {
          if (this.vx > 0) this.x = p.x - this.w;
          else if (this.vx < 0) this.x = p.x + p.w;
          this.vx = 0;
        }
      }

      // Vertical move & collide
      this.y += this.vy * dt;
      if (this.y < 0) {
        this.y = 0;
        if (this.vy < 0) this.vy = 0;
      }
      this.grounded = false;
      for (const p of platforms) {
        if (aabbOverlap(this, p)) {
          if (this.vy > 0) {
            this.y = p.y - this.h;
            this.vy = 0;
            this.grounded = true;
          } else if (this.vy < 0) {
            this.y = p.y + p.h;
            this.vy = 0;
          }
        }
      }

      // Update animation state
      this.animTime += dt;
      if (!this.grounded) {
        this.animState = this.vy < 0 ? "jump" : "fall";
      } else if (Math.abs(this.vx) > 20) {
        this.animState = "walk";
      } else {
        this.animState = "idle";
      }

      return {
        fellOut: this.y > worldHeight + 80,
        pressure: maxPressure,
      };
    }

    draw(ctx) {
      const cx = this.x + this.w * 0.5;
      const bottomY = this.y + this.h;

      // Subtle squash/stretch and bob based on animation state
      let scaleX = 1;
      let scaleY = 1;
      let bobY = 0;
      let stride = 0;

      if (this.animState === "idle") {
        bobY = Math.sin(this.animTime * 4) * 1.2;
      } else if (this.animState === "walk") {
        stride = Math.sin(this.animTime * 16);
        bobY = -Math.abs(stride) * 2.2;
      } else if (this.animState === "jump") {
        scaleX = 0.9;
        scaleY = 1.1;
      } else if (this.animState === "fall") {
        scaleX = 1.07;
        scaleY = 0.94;
      }

      ctx.save();
      ctx.translate(cx, bottomY + bobY);
      ctx.scale(scaleX * this.facing, scaleY);

      // Clear contact shadow on ground
      if (this.grounded) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.ellipse(0, 0, 12, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Articulated legs / boots
      const legSwing = this.animState === "walk" ? stride * 6 : this.animState === "jump" ? -3 : this.animState === "fall" ? 4 : 0;
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#12151a";
      // Back leg
      ctx.fillStyle = "#1f2a38";
      ctx.beginPath();
      ctx.roundRect(-6 - legSwing * 0.5, -10, 6, 10, 2);
      ctx.fill();
      ctx.stroke();
      // Front leg
      ctx.fillStyle = "#2b394a";
      ctx.beginPath();
      ctx.roundRect(1 + legSwing * 0.5, -10, 6, 10, 2);
      ctx.fill();
      ctx.stroke();

      // Steam backpack
      ctx.fillStyle = "#8a621f";
      ctx.strokeStyle = "#12151a";
      ctx.beginPath();
      ctx.roundRect(-15, -24, 7, 14, 2);
      ctx.fill();
      ctx.stroke();
      if (this.inSteam || this.animState === "jump") {
        ctx.fillStyle = "#9ef0ff";
        ctx.fillRect(-14, -22, 3, 5);
      }

      // Suit torso
      ctx.fillStyle = "#2b394a";
      ctx.strokeStyle = "#f2c96b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-10, -26, 20, 18, 5);
      ctx.fill();
      ctx.stroke();

      // Brass belt buckle
      ctx.fillStyle = "#d9a441";
      ctx.fillRect(-9, -14, 18, 3);

      // Brass helmet with clear dark outer rim
      ctx.fillStyle = "#d9a441";
      ctx.strokeStyle = "#12151a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, -27, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Glowing visor glass
      ctx.fillStyle = this.inSteam ? "#b3f6ff" : "#6fd3e6";
      ctx.strokeStyle = "#1b2833";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(4, -28, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Visor specular highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
      ctx.beginPath();
      ctx.arc(5.5, -29.5, 1.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     Level Definitions
     ------------------------------------------------------------------------ */
  function createLevels() {
    return [
      {
        name: "Boiler Entry",
        width: 1200,
        height: 540,
        spawn: { x: 64, y: 410 },
        platforms: [
          new Platform(0, 480, 340, 60, "stone"),
          new Platform(380, 420, 150, 14, "bridge"),
          new Platform(580, 480, 210, 60, "stone"),
          new Platform(650, 270, 180, 22, "brass"),
          new Platform(900, 210, 300, 24, "brass"),
          new Platform(920, 480, 280, 60, "stone"),
        ],
        vents: [
          new SteamVent(510, 480, 56, 260, 1850),
          new SteamVent(820, 480, 60, 310, 1950),
        ],
        dials: [
          new MicrometerDial(250, 430),
          new MicrometerDial(455, 370),
          new MicrometerDial(740, 220),
          new MicrometerDial(990, 160),
        ],
        hazards: [new Hazard(340, 522, 165, 18)],
        marbles: [
          new RollingMarble(430, 398, 10, 75, true),
          new RollingMarble(690, 248, 11, -88, true),
        ],
        goal: new GoalValve(1100, 154),
      },
      {
        name: "Pulsed Manifold",
        width: 1380,
        height: 540,
        spawn: { x: 56, y: 400 },
        platforms: [
          new Platform(0, 460, 260, 80, "stone"),
          new Platform(340, 330, 150, 14, "bridge"),
          new Platform(580, 260, 150, 14, "bridge"),
          new Platform(820, 360, 160, 22, "brass"),
          new Platform(1060, 220, 320, 24, "brass"),
          new Platform(500, 490, 240, 50, "stone"),
        ],
        vents: [
          new SteamVent(270, 500, 58, 300, 1950, { on: 2.3, off: 1.2, phase: 0 }),
          new SteamVent(510, 490, 50, 280, 1900, { on: 2.0, off: 1.4, phase: 0.6 }),
          new SteamVent(745, 500, 58, 320, 2000, { on: 2.2, off: 1.3, phase: 1.2 }),
          new SteamVent(990, 500, 58, 330, 2050),
        ],
        marbles: [
          new RollingMarble(410, 308, 10, 85, true),
          new RollingMarble(650, 238, 10, -95, true),
          new RollingMarble(890, 338, 11, 105, true),
        ],
        dials: [
          new MicrometerDial(415, 280),
          new MicrometerDial(655, 210),
          new MicrometerDial(900, 310),
          new MicrometerDial(1140, 170),
        ],
        hazards: [new Hazard(500, 472, 240, 18)],
        goal: new GoalValve(1265, 164),
      },
      {
        name: "Core Micrometer",
        width: 1520,
        height: 580,
        spawn: { x: 52, y: 450 },
        platforms: [
          new Platform(0, 510, 240, 70, "stone"),
          new Platform(320, 390, 130, 22, "brass"),
          new Platform(530, 290, 130, 22, "brass"),
          new Platform(740, 210, 140, 22, "brass"),
          new Platform(970, 330, 140, 22, "brass"),
          new Platform(1210, 200, 310, 24, "brass"),
        ],
        vents: [
          new SteamVent(250, 540, 56, 300, 2000),
          new SteamVent(460, 540, 56, 340, 2050, { on: 2.0, off: 1.2, phase: 0.4 }),
          new SteamVent(670, 540, 56, 380, 2100, { on: 2.0, off: 1.3, phase: 1.4 }),
          new SteamVent(890, 540, 58, 340, 2050),
          new SteamVent(1130, 540, 62, 390, 2150, { on: 2.4, off: 1.1, phase: 0.8 }),
        ],
        dials: [
          new MicrometerDial(385, 340),
          new MicrometerDial(595, 240),
          new MicrometerDial(810, 160),
          new MicrometerDial(1040, 280),
          new MicrometerDial(1290, 150),
        ],
        hazards: [
          new Hazard(310, 558, 150, 22),
          new Hazard(730, 558, 160, 22),
        ],
        goal: new GoalValve(1410, 144),
      },
    ];
  }

  /* ------------------------------------------------------------------------
     Renderer Helpers
     ------------------------------------------------------------------------ */
  function drawBackground(ctx, camera, time) {
    // Deep volcanic caldera gradient
    const bg = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    bg.addColorStop(0, "#101622");
    bg.addColorStop(0.45, "#1b202d");
    bg.addColorStop(0.78, "#2d1d1c");
    bg.addColorStop(1, "#451e16");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Distant volcanic mountain silhouettes (slow parallax)
    const farShift = -(camera.x * 0.12) % 480;
    ctx.fillStyle = "#191822";
    for (let base = farShift - 480; base < LOGICAL_WIDTH + 480; base += 480) {
      ctx.beginPath();
      ctx.moveTo(base, LOGICAL_HEIGHT);
      ctx.lineTo(base + 110, 250);
      ctx.lineTo(base + 195, 295);
      ctx.lineTo(base + 305, 190);
      ctx.lineTo(base + 410, 275);
      ctx.lineTo(base + 480, 330);
      ctx.lineTo(base + 480, LOGICAL_HEIGHT);
      ctx.closePath();
      ctx.fill();

      // Subtle glowing lava trickle on distant volcano cone
      ctx.strokeStyle = `rgba(255, 118, 45, ${0.28 + Math.sin(time * 2.5 + base) * 0.08})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(base + 305, 194);
      ctx.lineTo(base + 298, 250);
      ctx.lineTo(base + 312, 315);
      ctx.stroke();
    }

    // Distant atmospheric haze
    const haze = ctx.createLinearGradient(0, 240, 0, LOGICAL_HEIGHT);
    haze.addColorStop(0, "rgba(111, 211, 230, 0)");
    haze.addColorStop(0.55, "rgba(216, 241, 245, 0.05)");
    haze.addColorStop(1, "rgba(255, 110, 45, 0.18)");
    ctx.fillStyle = haze;
    ctx.fillRect(0, 240, LOGICAL_WIDTH, LOGICAL_HEIGHT - 240);

    // Midground basalt columns & geothermal pipes (medium parallax)
    const midShift = -(camera.x * 0.25) % 220;
    for (let x = midShift - 220; x < LOGICAL_WIDTH + 220; x += 220) {
      ctx.fillStyle = "rgba(22, 24, 32, 0.55)";
      ctx.fillRect(x, 0, 18, 120 + Math.abs(Math.sin(x) * 60));
      ctx.strokeStyle = "rgba(217, 164, 65, 0.08)";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(x + 90, 0);
      ctx.lineTo(x + 90, LOGICAL_HEIGHT);
      ctx.stroke();
    }

    // Animated underground lava glow & ripples along floor
    const pulse = 0.22 + Math.sin(time * 2.6) * 0.05;
    const glow = ctx.createLinearGradient(0, LOGICAL_HEIGHT - 130, 0, LOGICAL_HEIGHT);
    glow.addColorStop(0, "rgba(232, 93, 63, 0)");
    glow.addColorStop(0.65, `rgba(255, 106, 43, ${pulse * 0.6})`);
    glow.addColorStop(1, `rgba(255, 145, 55, ${pulse})`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, LOGICAL_HEIGHT - 130, LOGICAL_WIDTH, 130);
  }

  /* ------------------------------------------------------------------------
     Geothermal Geyser Basin Main Menu Scene
     ------------------------------------------------------------------------ */
  function drawGear(ctx, x, y, radius, teeth, angle, fill, stroke) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const a0 = (i / teeth) * Math.PI * 2;
      const a1 = ((i + 0.35) / teeth) * Math.PI * 2;
      const a2 = ((i + 0.5) / teeth) * Math.PI * 2;
      const a3 = ((i + 0.85) / teeth) * Math.PI * 2;
      const rIn = radius - 6;
      const rOut = radius + 6;
      if (i === 0) ctx.moveTo(Math.cos(a0) * rIn, Math.sin(a0) * rIn);
      else ctx.lineTo(Math.cos(a0) * rIn, Math.sin(a0) * rIn);
      ctx.lineTo(Math.cos(a1) * rOut, Math.sin(a1) * rOut);
      ctx.lineTo(Math.cos(a2) * rOut, Math.sin(a2) * rOut);
      ctx.lineTo(Math.cos(a3) * rIn, Math.sin(a3) * rIn);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = "#191c22";
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawMenuScene(ctx, time, menuParticles) {
    // 1. Volcanic twilight sky
    const sky = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    sky.addColorStop(0, "#101622");
    sky.addColorStop(0.42, "#241d29");
    sky.addColorStop(0.75, "#42211b");
    sky.addColorStop(1, "#6b2916");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Warm caldera horizon glow
    const horizonGlow = ctx.createRadialGradient(
      LOGICAL_WIDTH * 0.5,
      LOGICAL_HEIGHT * 0.88,
      40,
      LOGICAL_WIDTH * 0.5,
      LOGICAL_HEIGHT * 0.88,
      540
    );
    horizonGlow.addColorStop(0, "rgba(255, 130, 50, 0.42)");
    horizonGlow.addColorStop(0.5, "rgba(220, 75, 30, 0.16)");
    horizonGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = horizonGlow;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // 2. Distant caldera ridges
    ctx.fillStyle = "#1d1820";
    ctx.beginPath();
    ctx.moveTo(0, 390);
    ctx.lineTo(130, 260);
    ctx.lineTo(250, 330);
    ctx.lineTo(410, 215);
    ctx.lineTo(540, 310);
    ctx.lineTo(710, 200);
    ctx.lineTo(845, 290);
    ctx.lineTo(960, 240);
    ctx.lineTo(960, 540);
    ctx.lineTo(0, 540);
    ctx.closePath();
    ctx.fill();

    // 3. Steaming geyser plumes in background
    const vents = [
      { x: 145, baseY: 425, w: 46, h: 255 },
      { x: 785, baseY: 418, w: 52, h: 275 },
      { x: 265, baseY: 465, w: 32, h: 170 },
      { x: 675, baseY: 460, w: 34, h: 185 },
    ];
    for (const v of vents) {
      const grad = ctx.createLinearGradient(0, v.baseY, 0, v.baseY - v.h);
      grad.addColorStop(0, "rgba(216, 241, 245, 0.34)");
      grad.addColorStop(0.5, "rgba(111, 211, 230, 0.16)");
      grad.addColorStop(1, "rgba(216, 241, 245, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(v.x - v.w * 0.4, v.baseY);
      ctx.lineTo(v.x - v.w * 1.15 + Math.sin(time * 2 + v.x) * 8, v.baseY - v.h);
      ctx.lineTo(v.x + v.w * 1.15 + Math.cos(time * 1.8 + v.x) * 8, v.baseY - v.h);
      ctx.lineTo(v.x + v.w * 0.4, v.baseY);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Mechanical micrometer towers (left & right framing)
    drawGear(ctx, 88, 325, 42, 12, time * 0.45, "#7d5b20", "#e3b659");
    drawGear(ctx, 134, 378, 26, 8, -time * 0.7, "#5c4215", "#d9a441");
    drawGear(ctx, 872, 315, 46, 12, -time * 0.4, "#7d5b20", "#e3b659");
    drawGear(ctx, 822, 374, 28, 9, time * 0.65, "#5c4215", "#d9a441");

    // Left brass gauge pipe & dial
    ctx.fillStyle = "#5c4215";
    ctx.fillRect(66, 220, 14, 240);
    ctx.fillStyle = "#8a621f";
    ctx.fillRect(68, 220, 5, 240);
    ctx.save();
    ctx.translate(73, 212);
    ctx.fillStyle = "#171c24";
    ctx.strokeStyle = "#f2c96b";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const needleAngle = -0.8 + Math.sin(time * 1.9) * 0.9;
    ctx.strokeStyle = "#6fd3e6";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(needleAngle) * 20, Math.sin(needleAngle) * 20);
    ctx.stroke();
    ctx.fillStyle = "#f2c96b";
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Right brass vent pipe & pressure collar
    ctx.fillStyle = "#5c4215";
    ctx.fillRect(880, 200, 18, 260);
    ctx.fillStyle = "#d9a441";
    ctx.fillRect(874, 260, 30, 10);
    ctx.fillRect(874, 340, 30, 10);

    // 5. Glowing lava basin floor
    const lavaPulse = 0.85 + Math.sin(time * 3.2) * 0.15;
    const lavaGrad = ctx.createLinearGradient(0, 480, 0, LOGICAL_HEIGHT);
    lavaGrad.addColorStop(0, `rgba(255, 190, 70, ${lavaPulse})`);
    lavaGrad.addColorStop(0.35, "#ff6a2b");
    lavaGrad.addColorStop(1, "#a62411");
    ctx.fillStyle = lavaGrad;
    ctx.fillRect(0, 492, LOGICAL_WIDTH, 48);

    // Lava surface ripples
    ctx.fillStyle = "rgba(255, 240, 175, 0.45)";
    for (let i = 0; i < 6; i++) {
      const rx = ((i * 190 + time * 24) % (LOGICAL_WIDTH + 120)) - 60;
      const rw = 48 + Math.sin(time * 2 + i) * 14;
      ctx.fillRect(rx, 495, rw, 4);
    }

    // 6. Foreground volcanic basalt rocks & vent nozzles
    ctx.fillStyle = "#221e24";
    ctx.beginPath();
    ctx.moveTo(0, 420);
    ctx.lineTo(120, 412);
    ctx.lineTo(225, 446);
    ctx.lineTo(310, 496);
    ctx.lineTo(0, 496);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(LOGICAL_WIDTH, 410);
    ctx.lineTo(830, 404);
    ctx.lineTo(725, 444);
    ctx.lineTo(635, 496);
    ctx.lineTo(LOGICAL_WIDTH, 496);
    ctx.closePath();
    ctx.fill();

    // Glowing rock fissures
    ctx.strokeStyle = `rgba(255, 118, 45, ${0.55 + Math.sin(time * 4) * 0.2})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(45, 494);
    ctx.lineTo(78, 462);
    ctx.lineTo(112, 448);
    ctx.moveTo(860, 492);
    ctx.lineTo(824, 455);
    ctx.lineTo(790, 444);
    ctx.stroke();

    // Center basalt island silhouette
    ctx.fillStyle = "#1c1920";
    ctx.beginPath();
    ctx.moveTo(320, 540);
    ctx.lineTo(375, 476);
    ctx.lineTo(585, 476);
    ctx.lineTo(640, 540);
    ctx.closePath();
    ctx.fill();

    // Animated steam & ember particles
    menuParticles.draw(ctx);
  }

  /* ------------------------------------------------------------------------
     Main Game Controller
     ------------------------------------------------------------------------ */
  class Game {
    constructor() {
      this.canvas = document.getElementById("game-canvas");
      this.ctx = this.canvas.getContext("2d");
      this.container = document.getElementById("canvas-container");

      // UI references
      this.hud = document.getElementById("hud");
      this.hudLevel = document.getElementById("hud-level");
      this.hudDials = document.getElementById("hud-dials");
      this.hudMarbles = document.getElementById("hud-marbles");
      this.hudCalib = document.getElementById("hud-calib");
      this.hudTimer = document.getElementById("hud-timer");
      this.tutorialBanner = document.getElementById("tutorial-banner");
      this.tutorialBadge = document.getElementById("tutorial-step-badge");
      this.tutorialText = document.getElementById("tutorial-text");
      this.tutorialStep = 0; // 0: rotate, 1: align, 2: reach valve
      this.hudPressureBar = document.getElementById("hud-pressure-bar");
      this.hudPressureText = document.getElementById("hud-pressure-text");
      this.hudFrictionBtn = document.getElementById("hud-friction-btn");
      this.menuOverlay = document.getElementById("menu-overlay");
      this.instructionsOverlay = document.getElementById("instructions-overlay");
      this.btnMenuPlay = document.getElementById("btn-menu-play");
      this.btnMenuInstructions = document.getElementById("btn-menu-instructions");
      this.btnMenuSound = document.getElementById("btn-menu-sound");
      this.menuSoundIcon = document.getElementById("menu-sound-icon");
      this.menuSoundLabel = document.getElementById("menu-sound-label");
      this.btnHudSound = document.getElementById("btn-hud-sound");
      this.btnInstructionsBack = document.getElementById("btn-instructions-back");
      this.overlay = document.getElementById("overlay");
      this.overlayTitle = document.getElementById("overlay-title");
      this.overlaySubtitle = document.getElementById("overlay-subtitle");
      this.overlayStats = document.getElementById("overlay-stats");
      this.btnPrimary = document.getElementById("btn-primary");
      this.btnSecondary = document.getElementById("btn-secondary");
      this.btnPause = document.getElementById("btn-pause");
      this.btnRestart = document.getElementById("btn-restart");
      this.microUI = document.getElementById("micrometer-ui");
      this.microNeedle = document.getElementById("micro-needle-group");
      this.microReadout = document.getElementById("micro-readout");
      this.btnMicroCCW = document.getElementById("btn-micro-ccw");
      this.btnMicroCW = document.getElementById("btn-micro-cw");
      this.microDial = document.getElementById("micro-dial");

      this.sound = new SoundManager();
      this.state = new GameStateManager();
      this.input = new InputHandler();
      this.input.bindTouchControls(document.getElementById("touch-controls"));
      this.particles = new ParticleSystem();
      this.menuParticles = new ParticleSystem();
      this.camera = new Camera(LOGICAL_WIDTH, LOGICAL_HEIGHT);
      this.levels = createLevels();
      this.currentLevel = this.levels[0];
      this.player = new Player(64, 410);

      this.time = 0;
      this.lastFrameTime = 0;
      this.accumulator = 0;
      this.rafId = null;

      this.bindUI();
      this.bindMicrometerMouse();
      this.state.subscribe(() => this.syncUI());
      this.handleResize();
      window.addEventListener("resize", () => this.handleResize());

      this.loadLevel(0);
      this.syncUI();
      this.startLoop();
    }

    bindMicrometerMouse() {
      const toWorld = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const sx = LOGICAL_WIDTH / rect.width;
        const sy = LOGICAL_HEIGHT / rect.height;
        return {
          x: (e.clientX - rect.left) * sx + this.camera.x,
          y: (e.clientY - rect.top) * sy + this.camera.y,
        };
      };

      this.canvas.addEventListener("pointerdown", (e) => {
        if (this.state.current !== GameStateType.PLAYING || !this.rigs) return;
        const pt = toWorld(e);
        for (const rig of this.rigs) {
          if (rig.hitTest(pt.x, pt.y)) {
            rig.dragging = true;
            rig.dragStartY = e.clientY;
            rig.dragStartVal = rig.targetValue;
            break;
          }
        }
      });

      window.addEventListener("pointermove", (e) => {
        if (!this.rigs) return;
        for (const rig of this.rigs) {
          if (rig.dragging) {
            const dy = rig.dragStartY - e.clientY;
            rig.targetValue = clamp(rig.dragStartVal + dy / 140, 0, 1);
          }
        }
      });

      window.addEventListener("pointerup", () => {
        if (!this.rigs) return;
        for (const rig of this.rigs) rig.dragging = false;
      });

      // Docked screw-thimble control panel buttons & drag
      if (this.btnMicroCCW && this.btnMicroCW && this.microDial) {
        this.btnMicroCCW.addEventListener("click", () => {
          this.sound.playClick();
          if (this.rigs && this.rigs[0]) this.rigs[0].adjust(-0.05);
        });
        this.btnMicroCW.addEventListener("click", () => {
          this.sound.playClick();
          if (this.rigs && this.rigs[0]) this.rigs[0].adjust(0.05);
        });
        this.microDial.addEventListener("pointerdown", (e) => {
          if (!this.rigs || !this.rigs[0]) return;
          this.rigs[0].dragging = true;
          this.rigs[0].dragStartY = e.clientY;
          this.rigs[0].dragStartVal = this.rigs[0].targetValue;
        });
      }
    }

    bindUI() {
      this.btnMenuPlay.addEventListener("click", () => {
        this.sound.playClick();
        this.instructionsOverlay.classList.add("hidden");
        this.state.resetRun();
        this.loadLevel(0);
        this.state.setState(GameStateType.PLAYING);
      });
      this.btnMenuInstructions.addEventListener("click", () => {
        this.sound.playClick();
        this.menuOverlay.classList.add("hidden");
        this.instructionsOverlay.classList.remove("hidden");
      });
      this.btnInstructionsBack.addEventListener("click", () => {
        this.sound.playClick();
        this.instructionsOverlay.classList.add("hidden");
        this.menuOverlay.classList.remove("hidden");
      });
      const toggleSoundUI = () => {
        const on = this.sound.toggle();
        this.menuSoundIcon.textContent = on ? "🔊" : "🔇";
        this.menuSoundLabel.textContent = on ? "Sound: On" : "Sound: Off";
        this.btnHudSound.textContent = on ? "🔊" : "🔇";
      };
      this.btnMenuSound.addEventListener("click", toggleSoundUI);
      this.btnHudSound.addEventListener("click", toggleSoundUI);
      if (this.hudFrictionBtn) {
        this.hudFrictionBtn.addEventListener("click", () => {
          this.sound.playClick();
          this.state.frictionMode = this.state.frictionMode === "high" ? "zero" : "high";
          this.state.notify();
        });
      }

      this.btnPrimary.addEventListener("click", () => {
        this.sound.playClick();
        this.handlePrimaryAction();
      });
      this.btnSecondary.addEventListener("click", () => {
        this.sound.playClick();
        if (this.state.current === GameStateType.LEVEL_COMPLETE) {
          this.restartLevel();
          this.state.setState(GameStateType.PLAYING);
          return;
        }
        this.state.resetRun();
        this.loadLevel(0);
        this.state.setState(GameStateType.MENU);
      });
      this.btnPause.addEventListener("click", () => {
        this.sound.playClick();
        this.togglePause();
      });
      this.btnRestart.addEventListener("click", () => {
        this.sound.playClick();
        if (this.state.current === GameStateType.PLAYING || this.state.current === GameStateType.PAUSED) {
          this.restartLevel();
          this.state.setState(GameStateType.PLAYING);
        }
      });
    }

    handlePrimaryAction() {
      switch (this.state.current) {
        case GameStateType.MENU:
          this.state.resetRun();
          this.loadLevel(0);
          this.state.setState(GameStateType.PLAYING);
          break;
        case GameStateType.PAUSED:
          this.state.setState(GameStateType.PLAYING);
          break;
        case GameStateType.LEVEL_COMPLETE:
          this.loadLevel(this.state.levelIndex + 1);
          this.state.setState(GameStateType.PLAYING);
          break;
        case GameStateType.GAME_OVER:
          this.restartLevel();
          this.state.setState(GameStateType.PLAYING);
          break;
        case GameStateType.VICTORY:
          this.state.resetRun();
          this.loadLevel(0);
          this.state.setState(GameStateType.PLAYING);
          break;
      }
    }

    togglePause() {
      if (this.state.current === GameStateType.PLAYING) {
        this.state.setState(GameStateType.PAUSED);
      } else if (this.state.current === GameStateType.PAUSED) {
        this.state.setState(GameStateType.PLAYING);
      }
    }

    loadLevel(index) {
      this.levels = createLevels();
      this.currentLevel = this.levels[clamp(index, 0, this.levels.length - 1)];
      this.rigs = [];
      // Attach mechanical micrometer rigs to narrow bridges in the level
      const bridges = this.currentLevel.platforms.filter((p) => p.kind === "bridge");
      if (bridges[0]) {
        this.rigs.push(new MicrometerRig(290, 425, bridges[0], { rangeX: 50, rangeY: -120, initialValue: 0.25, targetCalibration: 0.55 }));
      }
      if (bridges[1]) {
        this.rigs.push(new MicrometerRig(540, 395, bridges[1], { rangeX: -40, rangeY: -90, initialValue: 0.75, targetCalibration: 0.4 }));
      }
      this.player.reset(this.currentLevel.spawn.x, this.currentLevel.spawn.y);
      this.camera.setWorldSize(this.currentLevel.width, this.currentLevel.height);
      this.camera.x = 0;
      this.camera.y = 0;
      this.particles.clear();
      this.state.frictionMode = index === 1 ? "zero" : "high";
      this.tutorialStep = 0;
      this.roomPressure = 0;
      this.pressureWarningThreshold = 75;
      this.eruptionThreshold = 100;
      this.eruptionActive = false;
      this.eruptionTimer = 0;
      this.eruptionDuration = 2.6;
      this.warningPlayed = false;
      this.state.setLevelStats(index, this.currentLevel.dials.length);
    }

    restartLevel() {
      this.state.attempts += 1;
      this.loadLevel(this.state.levelIndex);
    }

    handleResize() {
      const rect = this.container.getBoundingClientRect();
      const targetAspect = LOGICAL_WIDTH / LOGICAL_HEIGHT;
      let width = rect.width;
      let height = width / targetAspect;
      if (height > rect.height) {
        height = rect.height;
        width = height * targetAspect;
      }

      const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
      this.canvas.style.width = `${Math.floor(width)}px`;
      this.canvas.style.height = `${Math.floor(height)}px`;
      this.canvas.width = Math.floor(LOGICAL_WIDTH * dpr);
      this.canvas.height = Math.floor(LOGICAL_HEIGHT * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    syncUI() {
      const s = this.state;
      const isPlaying = s.current === GameStateType.PLAYING;
      this.hud.classList.toggle("hidden", s.current === GameStateType.MENU);
      if (this.microUI) {
        const showMicro = isPlaying && this.rigs && this.rigs.length > 0;
        this.microUI.classList.toggle("hidden", !showMicro);
      }
      if (this.tutorialBanner) {
        this.tutorialBanner.classList.toggle("hidden", !(isPlaying && s.levelIndex === 0));
      }

      this.hudLevel.textContent = `${s.levelIndex + 1} / ${s.totalLevels}`;
      this.hudDials.textContent = `${s.collectedDials} / ${s.totalDials}`;
      if (this.hudMarbles) {
        this.hudMarbles.textContent = `${this.currentLevel.marbles ? this.currentLevel.marbles.length : 0}`;
      }
      if (this.hudTimer) {
        this.hudTimer.textContent = `${s.elapsedTime.toFixed(1)}s`;
      }
      this.hudPressureBar.style.width = `${clamp((s.pressurePsi / 100) * 100, 0, 100)}%`;
      this.hudPressureText.textContent = `${s.pressurePsi.toFixed(1)} PSI`;
      if (this.hudFrictionBtn) {
        const isZero = s.frictionMode === "zero";
        this.hudFrictionBtn.textContent = isZero ? "ZERO" : "HIGH";
        this.hudFrictionBtn.style.color = isZero ? "#6fd3e6" : "#f2c96b";
        this.hudFrictionBtn.style.borderColor = isZero ? "rgba(111, 211, 230, 0.55)" : "rgba(217, 164, 65, 0.45)";
      }

      if (s.current === GameStateType.MENU) {
        this.menuOverlay.classList.remove("hidden");
        this.overlay.classList.add("hidden");
        return;
      }

      this.menuOverlay.classList.add("hidden");
      this.instructionsOverlay.classList.add("hidden");

      if (isPlaying) {
        this.overlay.classList.add("hidden");
        return;
      }

      this.overlay.classList.remove("hidden");
      this.overlayStats.classList.add("hidden");
      this.btnSecondary.classList.add("hidden");

      if (s.current === GameStateType.PAUSED) {
        this.overlayTitle.textContent = "Paused";
        this.overlaySubtitle.textContent = `Chamber ${s.levelIndex + 1}: ${this.currentLevel.name}`;
        this.btnPrimary.textContent = "Resume";
        this.btnSecondary.classList.remove("hidden");
      } else if (s.current === GameStateType.LEVEL_COMPLETE) {
        const rig = this.rigs && this.rigs[0];
        const accuracy = rig ? Math.max(0, Math.round((1 - Math.abs(rig.value - rig.targetCalibration)) * 100)) : 100;
        const score = s.collectedDials * 100 + Math.round(accuracy * 5);
        const marbleCount = this.currentLevel.marbles ? this.currentLevel.marbles.length : 0;
        this.overlayTitle.textContent = "Chamber Calibrated!";
        this.overlaySubtitle.textContent = `${this.currentLevel.name} sealed successfully.`;
        this.overlayStats.textContent = `Score: ${score}  •  Marbles: ${marbleCount}/${marbleCount}  •  Accuracy: ${accuracy}%  •  Time: ${s.elapsedTime.toFixed(1)}s`;
        this.overlayStats.classList.remove("hidden");
        this.btnPrimary.textContent = "Continue to Level 2";
        this.btnSecondary.textContent = "Restart Level";
        this.btnSecondary.classList.remove("hidden");
      } else if (s.current === GameStateType.GAME_OVER) {
        this.overlayTitle.textContent = "Pressure Breach";
        this.overlaySubtitle.textContent = "You hit a steam hazard or fell into the vent shaft.";
        this.btnPrimary.textContent = "Retry Chamber";
        this.btnSecondary.classList.remove("hidden");
      } else if (s.current === GameStateType.VICTORY) {
        this.overlayTitle.textContent = "System Stabilized!";
        this.overlaySubtitle.textContent = "All geothermal chambers are calibrated and running at peak precision.";
        this.overlayStats.textContent = `Total Dials: ${s.totalScoreDials}  •  Time: ${s.elapsedTime.toFixed(1)}s`;
        this.overlayStats.classList.remove("hidden");
        this.btnPrimary.textContent = "Play Again";
      }
    }

    startLoop() {
      this.lastFrameTime = performance.now();
      const tick = (now) => {
        const frameDt = Math.min(MAX_FRAME_DT, (now - this.lastFrameTime) / 1000);
        this.lastFrameTime = now;

        this.accumulator += frameDt;
        while (this.accumulator >= FIXED_DT) {
          this.update(FIXED_DT);
          this.accumulator -= FIXED_DT;
        }

        this.render();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    update(dt) {
      this.time += dt;

      if (this.input.consumeJustPressed("KeyP") || this.input.consumeJustPressed("Escape")) {
        this.togglePause();
      }
      if (this.input.consumeJustPressed("KeyF")) {
        this.state.frictionMode = this.state.frictionMode === "high" ? "zero" : "high";
        this.state.notify();
      }
      if (this.input.consumeJustPressed("KeyR")) {
        if (this.state.current === GameStateType.PLAYING || this.state.current === GameStateType.GAME_OVER) {
          this.restartLevel();
          this.state.setState(GameStateType.PLAYING);
        }
      }

      // Spawn ambient steam & lava ember particles on main menu
      if (this.state.current === GameStateType.MENU) {
        if (Math.random() < 0.55) {
          const sx = Math.random() < 0.5 ? 145 + (Math.random() - 0.5) * 32 : 785 + (Math.random() - 0.5) * 36;
          this.menuParticles.spawn(
            sx,
            418,
            (Math.random() - 0.5) * 26,
            -(65 + Math.random() * 85),
            6 + Math.random() * 8,
            1.6 + Math.random() * 0.9,
            "rgba(216, 241, 245, 0.38)",
            12
          );
        }
        if (Math.random() < 0.3) {
          this.menuParticles.spawn(
            Math.random() * LOGICAL_WIDTH,
            492,
            (Math.random() - 0.5) * 24,
            -(40 + Math.random() * 70),
            2 + Math.random() * 2.5,
            1.4 + Math.random() * 1.2,
            Math.random() < 0.5 ? "#ffae42" : "#ff6a2b",
            -0.5
          );
        }
        this.menuParticles.update(dt);
      }

      // Always animate steam vents gently on playing
      if (this.state.current !== GameStateType.PAUSED) {
        for (const vent of this.currentLevel.vents) {
          vent.update(dt, this.particles);
        }
        if (this.rigs) {
          const dialDelta =
            ((this.input.keys.has("KeyE") || this.input.keys.has("BracketRight")) ? 0.8 * dt : 0) -
            ((this.input.keys.has("KeyQ") || this.input.keys.has("BracketLeft")) ? 0.8 * dt : 0);
          for (const rig of this.rigs) {
            if (dialDelta !== 0) rig.adjust(dialDelta);
            rig.update(dt);
          }
          if (this.rigs[0] && this.microNeedle && this.microReadout) {
            const rig = this.rigs[0];
            const deg = rig.value * 270 - 135;
            this.microNeedle.setAttribute("transform", `rotate(${deg.toFixed(1)} 50 50)`);
            const mm = (rig.value * 10).toFixed(2);
            this.microReadout.textContent = rig.isCalibrated ? `${mm} mm ✓` : `${mm} mm`;
            this.microReadout.style.color = rig.isCalibrated ? "#4ade80" : "#d8f1f5";

            // Level 1 interactive tutorial progression
            if (this.state.levelIndex === 0 && this.tutorialBadge && this.tutorialText) {
              if (this.tutorialStep === 0 && Math.abs(rig.value - 0.25) > 0.05) {
                this.tutorialStep = 1;
              }
              if (this.tutorialStep === 1 && rig.isCalibrated) {
                this.tutorialStep = 2;
              }
              if (this.tutorialStep === 0) {
                this.tutorialBadge.textContent = "STEP 1/3";
                this.tutorialText.textContent = "Rotate the micrometer dial (Q / E, arrows, or drag).";
              } else if (this.tutorialStep === 1) {
                this.tutorialBadge.textContent = "STEP 2/3";
                this.tutorialText.textContent = `Align the bridge to ${(rig.targetCalibration * 10).toFixed(1)} mm until it glows green.`;
              } else {
                this.tutorialBadge.textContent = "STEP 3/3 ✓";
                this.tutorialBadge.style.color = "#4ade80";
                this.tutorialText.textContent = "Bridge calibrated! Cross with the marbles & seal the valve.";
              }
            }
          }
        }
        if (this.currentLevel.marbles) {
          for (const marble of this.currentLevel.marbles) {
            marble.update(
              dt,
              this.currentLevel.platforms,
              this.currentLevel.vents,
              this.currentLevel.width,
              this.currentLevel.height,
              this.state.frictionMode
            );
          }
        }
        this.particles.update(dt);
      }

      if (this.state.current !== GameStateType.PLAYING) {
        this.input.endFrame();
        return;
      }

      this.state.elapsedTime += dt;
      // Alternate room friction states smoothly every 6s in Level 2
      if (this.state.levelIndex === 1) {
        const nextMode = Math.floor(this.state.elapsedTime / 6) % 2 === 0 ? "high" : "zero";
        if (this.state.frictionMode !== nextMode) {
          this.state.frictionMode = nextMode;
          this.state.notify();
        }
      }
      if (this.hudTimer) {
        this.hudTimer.textContent = `${this.state.elapsedTime.toFixed(1)}s`;
      }
      if (this.hudCalib) {
        if (this.rigs && this.rigs.length >= 2) {
          const r0 = this.rigs[0];
          const r1 = this.rigs[1];
          const bothOk = r0.isCalibrated && r1.isCalibrated;
          this.hudCalib.textContent = `${(r0.value * 10).toFixed(1)} | ${(r1.value * 10).toFixed(1)}mm${bothOk ? " ✓" : ""}`;
          this.hudCalib.style.color = bothOk ? "#4ade80" : "#f2c96b";
        } else if (this.rigs && this.rigs[0]) {
          const rig = this.rigs[0];
          this.hudCalib.textContent = rig.isCalibrated ? `${(rig.value * 10).toFixed(1)}mm ✓` : `${(rig.value * 10).toFixed(1)}mm`;
          this.hudCalib.style.color = rig.isCalibrated ? "#4ade80" : "#f2c96b";
        } else {
          this.hudCalib.textContent = "--";
          this.hudCalib.style.color = "#a69f8f";
        }
      }

      const result = this.player.update(
        dt,
        this.input,
        this.currentLevel.platforms,
        this.currentLevel.vents,
        this.particles,
        this.currentLevel.width,
        this.currentLevel.height
      );

      // Room-wide geothermal pressure buildup & coordinated eruption cycle
      if (!this.eruptionActive) {
        this.roomPressure = Math.min(this.eruptionThreshold, this.roomPressure + 11 * dt);
        if (this.roomPressure >= this.pressureWarningThreshold && !this.warningPlayed) {
          this.warningPlayed = true;
          this.sound.playWarning();
        }
        if (this.roomPressure >= this.eruptionThreshold) {
          this.eruptionActive = true;
          this.eruptionTimer = this.eruptionDuration;
          this.camera.shake(6, 0.45);
          this.sound.playEruption();
        }
      } else {
        this.eruptionTimer -= dt;
        this.roomPressure = Math.max(0, (this.eruptionTimer / this.eruptionDuration) * this.eruptionThreshold);
        for (const vent of this.currentLevel.vents) {
          vent.active = true;
          vent.pressure = 1;
        }
        if (this.eruptionTimer <= 0) {
          this.eruptionActive = false;
          this.eruptionTimer = 0;
          this.roomPressure = 0;
          this.warningPlayed = false;
        }
      }

      // Sync HUD pressure meter directly with room-wide accumulator
      this.state.pressurePsi = this.roomPressure;
      this.hudPressureBar.style.width = `${clamp(this.roomPressure, 0, 100)}%`;
      this.hudPressureText.textContent = this.eruptionActive
        ? "ERUPTING"
        : `${Math.max(0, this.roomPressure).toFixed(1)} PSI`;

      // Collectible dials
      for (const dial of this.currentLevel.dials) {
        if (!dial.collected && aabbOverlap(this.player, dial.rect)) {
          dial.collected = true;
          this.state.collectedDials += 1;
          this.state.totalScoreDials += 1;
          this.particles.burst(dial.x, dial.y, 12, "#f2c96b", 130);
          this.state.notify();
        }
      }

      if (this.state.elapsedTime >= 120) {
        this.state.setState(GameStateType.GAME_OVER);
      }

      // Hazards
      let dead = result.fellOut;
      for (const hazard of this.currentLevel.hazards) {
        if (aabbOverlap(this.player, hazard)) {
          dead = true;
          break;
        }
      }

      if (dead) {
        this.camera.shake(9, 0.25);
        this.particles.burst(
          this.player.x + this.player.w * 0.5,
          this.player.y + this.player.h * 0.5,
          16,
          "#e85d3f",
          160
        );
        this.state.setState(GameStateType.GAME_OVER);
      }

      // Goal valve
      if (aabbOverlap(this.player, this.currentLevel.goal)) {
        if (this.state.levelIndex + 1 >= this.levels.length) {
          this.state.setState(GameStateType.VICTORY);
        } else {
          this.state.setState(GameStateType.LEVEL_COMPLETE);
        }
      }

      this.camera.follow(this.player, dt);
      this.input.endFrame();
    }

    render() {
      const ctx = this.ctx;
      if (this.state.current === GameStateType.MENU) {
        drawMenuScene(ctx, this.time, this.menuParticles);
        return;
      }

      drawBackground(ctx, this.camera, this.time);

      ctx.save();
      ctx.translate(this.camera.offsetX, this.camera.offsetY);

      for (const p of this.currentLevel.platforms) {
        p.draw(ctx);
      }
      if (this.rigs) {
        for (const rig of this.rigs) {
          rig.draw(ctx);
        }
      }
      for (const v of this.currentLevel.vents) {
        v.draw(ctx, this.time);
      }
      for (const h of this.currentLevel.hazards) {
        h.draw(ctx, this.time);
      }
      for (const d of this.currentLevel.dials) {
        d.draw(ctx, this.time);
      }
      if (this.currentLevel.marbles) {
        for (const m of this.currentLevel.marbles) {
          m.draw(ctx);
        }
      }

      const unlocked = this.state.collectedDials >= this.state.totalDials;
      this.currentLevel.goal.draw(ctx, this.time, unlocked);

      this.particles.draw(ctx);
      this.player.draw(ctx);

      ctx.restore();
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    window.ventSteamGame = new Game();
  });
})();
