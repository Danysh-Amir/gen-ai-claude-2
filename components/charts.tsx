"use client";

// Single-series charts: one hue, thin marks, recessive grid, hover detail.
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const ACCENT = "#1e47a8";
const GRID = "#e4e4e7";
const tick = { fontSize: 12, fill: "#5f5f68" };
const tooltip = { contentStyle: { border: `1px solid ${GRID}`, borderRadius: 6, fontSize: 12 }, cursor: { fill: "rgba(24,24,27,0.04)" } };

const format = (kind: "count" | "money") => (v: number) => (kind === "money" ? `$${v.toLocaleString("en-US")}` : v.toLocaleString("en-US"));

export function HorizontalBars({ data, kind = "count", name }: { data: { label: string; value: number }[]; kind?: "count" | "money"; name: string }) {
  return (
    <div role="img" aria-label={`${name}: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height={data.length * 32 + 30}>
        <BarChart data={data} layout="vertical" margin={{ left: 0, right: 16, top: 0, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" tick={tick} axisLine={false} tickLine={false} tickFormatter={format(kind)} allowDecimals={false} />
          <YAxis type="category" dataKey="label" width={150} tick={tick} axisLine={{ stroke: GRID }} tickLine={false} />
          <Tooltip {...tooltip} formatter={(v) => [format(kind)(Number(v)), name]} />
          <Bar dataKey="value" fill={ACCENT} barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Columns({ data, name }: { data: { label: string; value: number }[]; name: string }) {
  return (
    <div role="img" aria-label={`${name}: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={data} margin={{ left: -16, right: 8, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" tick={tick} axisLine={{ stroke: GRID }} tickLine={false} />
          <YAxis tick={tick} axisLine={false} tickLine={false} allowDecimals={false} />
          <Tooltip {...tooltip} formatter={(v) => [Number(v), name]} />
          <Bar dataKey="value" fill={ACCENT} maxBarSize={32} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
