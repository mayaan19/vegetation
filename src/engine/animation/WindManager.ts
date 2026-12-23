import type { EngineConfig } from "../core/Config";
import type { SharedUniforms } from "../materials/SharedUniforms";

/** Integrates the wind state so that changing speed never causes a visible jump. */
export class WindManager {
  constructor(private u: SharedUniforms) {}

  configure(config: EngineConfig) {
    const w = config.wind;
    const a = (w.direction * Math.PI) / 180;
    this.u.uWindDir.value.set(Math.cos(a), Math.sin(a));
    this.u.uWind.value.set(w.strength, w.gustStrength, w.gustFrequency, w.turbulence);
    this.u.uFlex.value.set(w.treeFlex, w.grassFlex, w.leafMovement, 0);
    this.speed = w.speed;
    this.u.uWindZoneCount.value = Math.min(4, w.zones.length);
    this.u.uWindZones.value.forEach((z, i) => {
      const zone = w.zones[i];
      if (zone) z.set(zone.x, zone.z, zone.radius, zone.strength);
      else z.set(0, 0, 0, 1);
    });
  }

  private speed = 1;

  update(dt: number) {
    const u = this.u;
    u.uTime.value = (u.uTime.value + dt * Math.min(1.6, 0.35 + this.speed * 0.65)) % 3600;
    u.uWindPhase.value += dt * (0.5 + this.speed * 0.9);
    // Gust fronts cross the landscape at roughly 6 m/s per unit of speed.
    const travel = dt * this.speed * 6.5;
    u.uWindTravel.value.x += u.uWindDir.value.x * travel;
    u.uWindTravel.value.y += u.uWindDir.value.y * travel;
  }
}
