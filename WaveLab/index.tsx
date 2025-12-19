
import React, { useState, useCallback, useMemo, useRef, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, Grid, Center } from '@react-three/drei';
import * as THREE from 'three';
import { GoogleGenAI } from "@google/genai";

// --- 1. AI 服務 ---
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

const askPhysicsTutor = async (query: string, state: any) => {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-pro-preview",
      contents: query,
      config: {
        systemInstruction: `你是一位資深的物理教授。現在學生正在操作一個水波干涉模擬器。
        當前參數：波源1(f:${state.sources[0].frequency}), 波源2(f:${state.sources[1].frequency}), 波速:${state.speed}。
        請用專業且親切的中文解釋學生提出的現象。請簡短回覆，並使用 Markdown 格式。`,
      },
    });
    return response.text;
  } catch (e) {
    return "AI 助教目前無法連線，請檢查 API 金鑰。";
  }
};

// --- 2. 3D Shader ---
const WAVE_SHADER = {
  vertexShader: `
    varying float vDisplacement;
    uniform float uTime;
    uniform float uSpeed;
    uniform vec4 uSources[2]; 
    uniform float uFrequencies[2];

    void main() {
      float totalZ = 0.0;
      for(int i = 0; i < 2; i++) {
        float f = uFrequencies[i];
        float amp = uSources[i].z;
        float phase = uSources[i].w;
        float dist = distance(position.xy, uSources[i].xy);
        
        if(dist > 0.1) {
           float k = (6.28318 * f) / uSpeed;
           float omega = 6.28318 * f;
           totalZ += (amp / sqrt(dist * 0.5 + 1.0)) * sin(k * dist - omega * uTime + phase);
        }
      }
      vDisplacement = totalZ;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, position.y, totalZ, 1.0);
    }
  `,
  fragmentShader: `
    varying float vDisplacement;
    void main() {
      float norm = clamp((vDisplacement + 15.0) / 30.0, 0.0, 1.0);
      vec3 color = vec3(0.05, 0.2 + norm * 0.5, 0.6 + norm * 0.4);
      if(vDisplacement > 8.0) color += 0.2;
      gl_FragColor = vec4(color, 0.95);
    }
  `
};

// --- 3. 渲染組件 ---
const WaveSurface = ({ sources, speed }: any) => {
  const meshRef = useRef<any>(null);
  const uniforms = useMemo(() => ({
    uTime: { value: 0 },
    uSpeed: { value: speed * 2 },
    uSources: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uFrequencies: { value: [1.0, 1.0] }
  }), []);

  useFrame((state) => {
    if (meshRef.current) {
      meshRef.current.material.uniforms.uTime.value = state.clock.getElapsedTime();
      meshRef.current.material.uniforms.uSpeed.value = speed * 2;
      sources.forEach((s: any, i: number) => {
        meshRef.current.material.uniforms.uSources.value[i].set((s.x - 400) / 6.6, (300 - s.y) / 5.0, s.amplitude / 4.0, s.phase);
        meshRef.current.material.uniforms.uFrequencies.value[i] = s.frequency;
      });
    }
  });

  return (
    <mesh ref={meshRef} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[140, 140, 128, 128]} />
      <shaderMaterial vertexShader={WAVE_SHADER.vertexShader} fragmentShader={WAVE_SHADER.fragmentShader} uniforms={uniforms} transparent={true} side={THREE.DoubleSide} />
    </mesh>
  );
};

const WaveCanvas2D = ({ sources, speed, onMoveSource }: any) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isDragging = useRef<string | null>(null);

  useFrame(({ clock }) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const time = clock.getElapsedTime();
    const width = canvas.width;
    const height = canvas.height;
    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;

    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        let totalAmp = 0;
        sources.forEach((s: any) => {
          const dist = Math.hypot(x - s.x, y - s.y);
          const k = (6.28 * s.frequency) / speed;
          const omega = 6.28 * s.frequency;
          totalAmp += (s.amplitude / Math.sqrt(dist * 0.1 + 1)) * Math.sin(k * dist - omega * time + s.phase);
        });
        const norm = (totalAmp + 25) / 50;
        const idx = (y * width + x) * 4;
        data[idx] = 10 + norm * 30;
        data[idx + 1] = 30 + norm * 140;
        data[idx + 2] = 80 + norm * 175;
        data[idx + 3] = 255;
        // 快速填充 2x2
        const nextIdx = idx + 4;
        data[nextIdx] = data[idx]; data[nextIdx+1] = data[idx+1]; data[nextIdx+2] = data[idx+2]; data[nextIdx+3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    sources.forEach((s: any) => {
      ctx.beginPath(); ctx.arc(s.x, s.y, 10, 0, 7); ctx.fillStyle = 'white'; ctx.fill();
      ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 3; ctx.stroke();
    });
  });

  return <canvas ref={canvasRef} width={800} height={600} className="w-full h-full cursor-crosshair bg-black" onMouseDown={(e) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 800;
    const y = ((e.clientY - rect.top) / rect.height) * 600;
    const s = sources.find((s: any) => Math.hypot(s.x - x, s.y - y) < 40);
    if (s) isDragging.current = s.id;
  }} onMouseMove={(e) => {
    if (!isDragging.current) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    onMoveSource(isDragging.current, ((e.clientX - rect.left) / rect.width) * 800, ((e.clientY - rect.top) / rect.height) * 600);
  }} onMouseUp={() => isDragging.current = null} />;
};

// --- 4. App ---
const App = () => {
  const [sources, setSources] = useState([
    { id: 's1', x: 300, y: 300, amplitude: 25, phase: 0, frequency: 1.0 },
    { id: 's2', x: 500, y: 300, amplitude: 25, phase: 0, frequency: 1.0 },
  ]);
  const [params, setParams] = useState({ speed: 1.5, viewMode: '3D' });
  const [chat, setChat] = useState([{ role: 'ai', content: '同學你好！我是 AI 助教。你可以調整左側波源參數，或問我關於「干涉節線」的問題。' }]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const updateSource = (id: string, updates: any) => setSources(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s));
  const moveSource = (id: string, x: number, y: number) => setSources(prev => prev.map(s => s.id === id ? { ...s, x, y } : s));

  const handleSend = async (e: any) => {
    e.preventDefault();
    if (!input.trim() || loading) return;
    const q = input; setInput(''); setChat(p => [...p, { role: 'user', content: q }]);
    setLoading(true);
    const res = await askPhysicsTutor(q, { sources, speed: params.speed });
    setChat(p => [...p, { role: 'ai', content: res }]);
    setLoading(false);
  };

  return (
    <div className="flex h-screen w-screen bg-black text-gray-200 overflow-hidden font-sans">
      <aside className="w-80 border-r border-white/5 p-6 space-y-8 bg-gray-900/80 backdrop-blur-xl overflow-y-auto shrink-0">
        <div>
          <h1 className="text-2xl font-black text-blue-400 italic tracking-tighter">WAVELAB PRO</h1>
          <div className="flex bg-black/50 p-1 rounded-xl mt-4 border border-white/5">
            {['2D', '3D'].map(m => (
              <button key={m} onClick={() => setParams(p => ({ ...p, viewMode: m }))} className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${params.viewMode === m ? 'bg-blue-600 shadow-lg' : 'text-gray-500 hover:text-gray-300'}`}>{m}</button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
            <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">介質波速</label>
            <input type="range" min="0.5" max="5" step="0.1" value={params.speed} onChange={e => setParams(p => ({...p, speed: +e.target.value}))} className="w-full h-1.5 bg-gray-800 rounded-lg appearance-none cursor-pointer accent-blue-500" />
        </div>

        {sources.map((s, i) => (
          <div key={s.id} className="p-4 bg-white/5 rounded-2xl border border-white/5 space-y-4">
            <div className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full ${i===0?'bg-blue-500':'bg-cyan-500'}`}></div>
              <span className="text-xs font-bold uppercase">波源 {i+1}</span>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-[10px] flex justify-between text-gray-400">振幅 (A) <span className="text-white">{s.amplitude}</span></label>
                <input type="range" min="0" max="50" value={s.amplitude} onChange={e => updateSource(s.id, { amplitude: +e.target.value })} className="w-full h-1 accent-blue-500" />
              </div>
              <div>
                <label className="text-[10px] flex justify-between text-gray-400">頻率 (f) <span className="text-white">{s.frequency}Hz</span></label>
                <input type="range" min="0.1" max="3" step="0.1" value={s.frequency} onChange={e => updateSource(s.id, { frequency: +e.target.value })} className="w-full h-1 accent-blue-500" />
              </div>
              <div>
                <label className="text-[10px] flex justify-between text-gray-400">相位 (φ) <span className="text-white">{(s.phase/3.14).toFixed(1)}π</span></label>
                <input type="range" min="0" max="6.28" step="0.1" value={s.phase} onChange={e => updateSource(s.id, { phase: +e.target.value })} className="w-full h-1 accent-blue-500" />
              </div>
            </div>
          </div>
        ))}
      </aside>

      <main className="flex-1 relative flex flex-col">
        <div className="flex-1">
          <Canvas shadows>
            {params.viewMode === '3D' ? (
              <>
                <PerspectiveCamera makeDefault position={[0, 60, 80]} />
                <OrbitControls enableDamping />
                <ambientLight intensity={0.5} />
                <Suspense fallback={null}>
                  <WaveSurface sources={sources} speed={params.speed} />
                  <Grid infiniteGrid cellSize={10} sectionSize={50} cellColor="#1e293b" />
                </Suspense>
              </>
            ) : (
              <Suspense fallback={null}>
                <WaveCanvas2D sources={sources} speed={params.speed} onMoveSource={moveSource} />
              </Suspense>
            )}
          </Canvas>
        </div>

        <div className="absolute top-4 right-4 w-72 h-[400px] bg-gray-900/60 backdrop-blur-md rounded-3xl border border-white/10 flex flex-col shadow-2xl">
          <div className="p-4 border-b border-white/5 flex items-center gap-2">
            <i className="fas fa-robot text-blue-400"></i>
            <span className="text-xs font-bold uppercase tracking-tighter">AI 物理助教</span>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-4 scroll-smooth">
            {chat.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] px-3 py-2 rounded-2xl text-[11px] leading-relaxed ${m.role === 'user' ? 'bg-blue-600 text-white shadow-lg' : 'bg-white/10 text-gray-200'}`}>
                  {m.content}
                </div>
              </div>
            ))}
            {loading && <div className="text-[10px] text-gray-500 animate-pulse px-2">思考中...</div>}
          </div>
          <form onSubmit={handleSend} className="p-3 border-t border-white/5 flex gap-2">
            <input value={input} onChange={e => setInput(e.target.value)} placeholder="詢問物理解釋..." className="flex-1 bg-white/5 border border-white/10 rounded-xl px-4 py-2 text-[11px] focus:outline-none focus:border-blue-500" />
            <button className="bg-blue-600 w-8 h-8 rounded-xl flex items-center justify-center"><i className="fas fa-paper-plane text-[10px]"></i></button>
          </form>
        </div>
      </main>
    </div>
  );
};

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(<App />);
