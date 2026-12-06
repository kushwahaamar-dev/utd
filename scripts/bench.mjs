#!/usr/bin/env node
// Repeatable performance benchmark for core simulation hot paths:
// 1. Verilog cycle-accurate simulator (Basys 3 multiplexed 7-segment display + counter)
// 2. Flight collision engine (160m downtown city course with static + moving solids)
// 3. Flight demo route planner (sweptBox + clearPath over city courses)

import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const server = await createServer({
  root,
  logLevel: 'silent',
  resolve: { alias: { '@': resolve(root, 'src') } },
  server: { middlewareMode: true },
});

try {
  const { compileVerilog } = await server.ssrLoadModule('/src/lib/interp/verilog/sim.ts');
  const { PROFILES } = await server.ssrLoadModule('/src/lib/interp/profiles.ts');
  const { buildSolids, collide } = await server.ssrLoadModule('/src/lib/flight/world.ts');
  const { demoRoute } = await server.ssrLoadModule('/src/lib/flight/route.ts');
  const { flightOf } = await server.ssrLoadModule('/src/lib/flight/registry.ts');
  const { default: quad5 } = await server.ssrLoadModule('/src/content/drones/quad5.ts');

  const basys3 = PROFILES['basys3'];

  // Realistic Basys 3 multiplexed 4-digit 7-segment counter (matches lesson display workload)
  const displayVerilog = `
module top #(parameter CLK_HZ = 100000) (
  input  wire        clk,
  input  wire [15:0] sw,
  output wire [15:0] led,
  output reg  [6:0]  seg,
  output reg  [3:0]  an
);
  reg [19:0] cnt = 0;
  always @(posedge clk) cnt <= cnt + 1;
  wire [1:0] digit_sel = cnt[9:8];
  reg [3:0] nib;
  always @* begin
    case (digit_sel)
      2'd0: begin an = 4'b1110; nib = sw[3:0];   end
      2'd1: begin an = 4'b1101; nib = sw[7:4];   end
      2'd2: begin an = 4'b1011; nib = sw[11:8];  end
      default: begin an = 4'b0111; nib = sw[15:12]; end
    endcase
    case (nib)
      4'h0: seg = 7'b1000000;
      4'h1: seg = 7'b1111001;
      4'h2: seg = 7'b0100100;
      4'h3: seg = 7'b0110000;
      4'h4: seg = 7'b0011001;
      4'h5: seg = 7'b0010010;
      4'h6: seg = 7'b0000010;
      4'h7: seg = 7'b1111000;
      4'h8: seg = 7'b0000000;
      4'h9: seg = 7'b0010000;
      4'ha: seg = 7'b0001000;
      4'hb: seg = 7'b0000011;
      4'hc: seg = 7'b1000110;
      4'hd: seg = 7'b0100001;
      4'he: seg = 7'b0000110;
      default: seg = 7'b0001110;
    endcase
  end
  assign led = sw;
endmodule
`;

  function stats(times) {
    const sorted = [...times].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const p10 = sorted[Math.floor(sorted.length * 0.1)];
    const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
    return { n: sorted.length, med, min, max, p10, p90 };
  }

  function bench(name, runs, warmup, fn) {
    for (let i = 0; i < warmup; i++) fn();
    const times = [];
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      fn();
      times.push(performance.now() - t0);
    }
    const s = stats(times);
    console.log(
      `${name.padEnd(40)} | n=${s.n} | median=${s.med.toFixed(2)}ms | p10-p90=${s.p10.toFixed(2)}-${s.p90.toFixed(2)}ms | min-max=${s.min.toFixed(2)}-${s.max.toFixed(2)}ms`
    );
    return s;
  }

  // 1. Verilog simulator benchmark: 20,000 cycles per run
  const vSim = compileVerilog(displayVerilog, basys3, { CLK_HZ: 100_000 });
  vSim.setInput('sw', 0x1234);
  bench('verilog:sim.run(20k cycles)', 15, 3, () => {
    vSim.run(20_000);
  });

  // 2. Flight collision benchmark: 160m downtown course, 5,000 queries across time
  const flight = flightOf(quad5);
  const craft = flight.craft;
  const downtown = flight.courses.find((c) => c.id === 'downtown');
  const gauntlet = flight.courses.find((c) => c.id === 'gauntlet');
  const solids = buildSolids(downtown);
  const queries = Array.from({ length: 5000 }, (_, i) => ({
    x: 10 + ((i * 37) % 140),
    y: 10 + ((i * 53) % 140),
    z: 1 + ((i * 7) % 25),
    t: (i * 0.016) % 60,
  }));
  let hits = 0;
  bench(`flight:collide(5k queries, ${solids.length} solids)`, 15, 3, () => {
    hits = 0;
    for (let i = 0; i < queries.length; i++) {
      const q = queries[i];
      if (collide(solids, q.x, q.y, q.z, 0.16, q.t)) hits++;
    }
  });

  // 3. Flight demo route planner benchmark
  bench('flight:demoRoute(downtown+gauntlet)', 11, 2, () => {
    demoRoute(downtown, craft);
    demoRoute(gauntlet, craft);
  });

  // Sanity print so work isn't dead-code eliminated
  console.log(`(sanity: verilog cycles=${vSim.cycles}, collide hits=${hits}, courses=${flight.courses.length})`);
} finally {
  await server.close();
}
