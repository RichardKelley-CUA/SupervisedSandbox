const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
const controlButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.control-button'));
const linearModelButton = document.getElementById('linear-button') as HTMLButtonElement | null;
const nnModelButton = document.getElementById('nn-button') as HTMLButtonElement | null;
const wxSlider = document.getElementById('slope-slider') as HTMLInputElement | null; // hidden legacy control
const wySlider = document.getElementById('intercept-slider') as HTMLInputElement | null; // hidden legacy control
const bSlider = document.getElementById('bias-slider') as HTMLInputElement | null; // hidden legacy control
// Network diagram + contextual slider
const linearSvg = document.getElementById('linear-svg') as SVGSVGElement | null;
const nnSvg = document.getElementById('nn-svg') as SVGSVGElement | null;
const edgeSliderGroup = document.getElementById('edge-slider-group') as HTMLDivElement | null;
const edgeSlider = document.getElementById('edge-slider') as HTMLInputElement | null;
const edgeValue = document.getElementById('edge-value') as HTMLElement | null;
const wxValue = document.querySelector<HTMLElement>('[data-value="slope"]');
const wyValue = document.querySelector<HTMLElement>('[data-value="intercept"]');
const bValue = document.getElementById('bias-value');
const lossValue = document.getElementById('loss-value');
const bceValue = document.getElementById('bce-value');
const optimizeStepButton = document.getElementById('optimize-step-button') as HTMLButtonElement | null;
const optimizeButton = document.getElementById('optimize-button') as HTMLButtonElement | null;
const resetButton = document.getElementById('reset-button') as HTMLButtonElement | null;
const clearPointsButton = document.getElementById('clear-points-button') as HTMLButtonElement | null;
const saveCanvasButton = document.getElementById('save-canvas-button') as HTMLButtonElement | null;
const loadCanvasButton = document.getElementById('load-canvas-button') as HTMLButtonElement | null;
const loadFileInput = document.getElementById('load-file-input') as HTMLInputElement | null;
const stepSizeSlider = document.getElementById('step-size-slider') as HTMLInputElement | null;
const stepSizeValue = document.getElementById('step-size-value');
const animateCheckbox = document.getElementById('animate-checkbox') as HTMLInputElement | null;
// Modal elements
const modalBackdrop = document.getElementById('modal-backdrop') as HTMLDivElement | null;
const confirmModal = document.getElementById('confirm-modal') as HTMLDivElement | null;
const confirmClearBtn = document.getElementById('confirm-clear') as HTMLButtonElement | null;
const cancelClearBtn = document.getElementById('cancel-clear') as HTMLButtonElement | null;

if (!canvas) {
  throw new Error('Missing canvas element in document.');
}

if (controlButtons.length === 0) {
  throw new Error('No control buttons found.');
}

if (
  !linearModelButton ||
  !nnModelButton ||
  !wxSlider ||
  !wySlider ||
  !bSlider ||
  !wxValue ||
  !wyValue ||
  !bValue ||
  !lossValue ||
  !bceValue ||
  !optimizeStepButton ||
  !optimizeButton ||
  !resetButton ||
  !clearPointsButton ||
  !saveCanvasButton ||
  !loadCanvasButton ||
  !loadFileInput ||
  !stepSizeSlider ||
  !stepSizeValue ||
  !animateCheckbox
) {
  throw new Error('Linear model controls are missing from the document.');
}
if (!linearSvg || !nnSvg || !edgeSliderGroup || !edgeSlider || !edgeValue) {
  throw new Error('Network diagram controls are missing from the document.');
}
if (!modalBackdrop || !confirmModal || !confirmClearBtn || !cancelClearBtn) {
  throw new Error('Modal controls are missing from the document.');
}

const ctx = canvas.getContext('2d');

if (!ctx) {
  throw new Error('Unable to acquire 2D rendering context.');
}

type SymbolType = 'X' | 'O';

interface Dimensions {
  width: number;
  height: number;
  dpr: number;
}

interface Drawing {
  symbol: SymbolType;
  x: number;
  y: number;
}

interface PlaneGeometry {
  wx: number;
  wy: number;
  b: number;
}

interface ModelEvaluation {
  zeroOneLoss: number;
  crossEntropy: number;
  gradWx: number;
  gradWy: number;
  gradB: number;
  gradientNorm: number;
}

const dimensions: Dimensions = {
  width: canvas.width,
  height: canvas.height,
  dpr: window.devicePixelRatio || 1
};

const drawings: Drawing[] = [];
let linearModelActive = false;
let selectedSymbol: SymbolType = 'X';
const symbolRadius = 12;
const hitRadius = symbolRadius + 10;

let draggingState: { drawing: Drawing; pointerId: number } | null = null;
let suppressNextClick = false;

const applySelectionState = (button: HTMLButtonElement): void => {
  controlButtons.forEach((other) => {
    if (other === button) {
      other.classList.add('selected');
    } else {
      other.classList.remove('selected');
    }
  });
};

controlButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const symbol = button.dataset.symbol === 'O' ? 'O' : 'X';
    selectedSymbol = symbol;
    applySelectionState(button);
  });
});

const applySignClass = (el: HTMLElement | null, v: number): void => {
  if (!el) return;
  el.classList.remove('value-pos', 'value-neg');
  if (v > 1e-12) el.classList.add('value-pos');
  else if (v < -1e-12) el.classList.add('value-neg');
};

const updateSliderValueLabels = (): void => {
  const wxNum = Number(wxSlider.value);
  const wyNum = Number(wySlider.value);
  const bNum = Number(bSlider.value);
  wxValue.textContent = Number.isFinite(wxNum) ? wxNum.toFixed(3) : '0.000';
  wyValue.textContent = Number.isFinite(wyNum) ? wyNum.toFixed(3) : '0.000';
  if (bValue) bValue.textContent = Number.isFinite(bNum) ? bNum.toFixed(3) : '0.000';
  // color by sign for legacy labels
  applySignClass(wxValue, wxNum);
  applySignClass(wyValue, wyNum);
  applySignClass(bValue, bNum);
  // if a contextual edge is selected, mirror into its display
  if (selectedEdgeLinear) {
    const v = selectedEdgeLinear === 'wx' ? wxNum : selectedEdgeLinear === 'wy' ? wyNum : bNum;
    edgeValue.textContent = Number.isFinite(v) ? v.toFixed(3) : '0.000';
    applySignClass(edgeValue, v);
  } else if (selectedEdgeGeneric) {
    const v = nnWeights.get(selectedEdgeGeneric.key) ?? 0;
    edgeValue.textContent = Number(v).toFixed(3);
    applySignClass(edgeValue, v);
  }
};

const updateStepSizeLabel = (): void => {
  const rawValue = Number(stepSizeSlider.value);
  const normalized = Number.isFinite(rawValue) && rawValue > 0 ? rawValue : 1;
  stepSizeValue.textContent = normalized.toFixed(2);
};

const getStepSize = (): number => {
  const value = Number(stepSizeSlider.value);
  if (!Number.isFinite(value) || value <= 0) {
    return 1;
  }
  return value;
};

const EPSILON = 1e-7;

// Update NN edge stroke classes and brightness based on weight sign and magnitude
const updateNNEdgeColors = (): void => {
  if (!nnSvg) return;
  const maxMag = 8; // scale for opacity mapping vs [-10,10]
  const minOpacity = 0.35;
  const maxOpacity = 1.0;
  nnSvg.querySelectorAll('line[data-edge]').forEach((el) => {
    const key = (el as HTMLElement).getAttribute('data-edge');
    if (!key) return;
    const w = nnWeights.get(key) ?? 0;
    el.classList.remove('pos', 'neg', 'zero');
    if (w > 1e-6) el.classList.add('pos');
    else if (w < -1e-6) el.classList.add('neg');
    else el.classList.add('zero');
    const mag = Math.min(Math.abs(w) / maxMag, 1);
    const opacity = (minOpacity + (maxOpacity - minOpacity) * mag).toFixed(2);
    const lineEl = el as SVGLineElement;
    lineEl.style.opacity = opacity;
    // Apply explicit stroke color by sign; preserve selected highlight
    if (el.classList.contains('selected')) {
      lineEl.style.stroke = '';
    } else if (w > 1e-6) {
      lineEl.style.stroke = 'rgb(34, 197, 94)'; // green
    } else if (w < -1e-6) {
      lineEl.style.stroke = 'rgb(239, 68, 68)'; // red
    } else {
      lineEl.style.stroke = 'rgb(229, 231, 235)'; // neutral
    }
  });
};

// Update Linear edge coloring (sign + magnitude) similar to NN
const updateLinearEdgeColors = (): void => {
  if (!linearSvg) return;
  const edgeMap: Array<{ id: string; value: number }> = [
    { id: 'edge-wx', value: Number(wxSlider.value) },
    { id: 'edge-wy', value: Number(wySlider.value) },
  ];
  const maxMag = 200; // slider range for wx/wy; bias smaller but mapped similarly
  const minOpacity = 0.35;
  const maxOpacity = 1.0;
  edgeMap.forEach(({ id, value }) => {
    const el = document.getElementById(id) as SVGLineElement | null;
    if (!el) return;
    el.classList.remove('pos', 'neg', 'zero');
    if (value > 1e-6) el.classList.add('pos');
    else if (value < -1e-6) el.classList.add('neg');
    else el.classList.add('zero');
    const mag = Math.min(Math.abs(value) / maxMag, 1);
    const opacity = (minOpacity + (maxOpacity - minOpacity) * mag).toFixed(2);
    // Preserve selected highlight styling
    if (!el.classList.contains('selected')) {
      if (value > 1e-6) el.style.stroke = 'rgb(34, 197, 94)';
      else if (value < -1e-6) el.style.stroke = 'rgb(239, 68, 68)';
      else el.style.stroke = 'rgb(229, 231, 235)';
    } else {
      el.style.stroke = '';
    }
    el.style.opacity = opacity;
  });
};

const evaluateModel = (wx: number, wy: number, b: number): ModelEvaluation => {
  const epsilon = EPSILON;

  let incorrect = 0;
  let crossEntropySum = 0;
  let gradWx = 0;
  let gradWy = 0;
  let gradB = 0;

  drawings.forEach(({ symbol, x, y }) => {
    const distance = wx * x + wy * y + b;
    const probability = 1 / (1 + Math.exp(-distance));
    const target = symbol === 'O' ? 1 : 0;
    const clampedProbability = Math.min(Math.max(probability, epsilon), 1 - epsilon);

    crossEntropySum += -(target * Math.log(clampedProbability) + (1 - target) * Math.log(1 - clampedProbability));

    const error = probability - target;
    gradWx += error * x;
    gradWy += error * y;
    gradB += error;

    const predicted = probability >= 0.5 ? 'O' : 'X';
    if (predicted !== symbol) {
      incorrect += 1;
    }
  });

  const sampleCount = drawings.length || 1;
  gradWx /= sampleCount;
  gradWy /= sampleCount;
  gradB /= sampleCount;

  return {
    zeroOneLoss: incorrect / sampleCount,
    crossEntropy: crossEntropySum / sampleCount,
    gradWx,
    gradWy,
    gradB,
    gradientNorm: Math.hypot(gradWx, gradWy, gradB)
  };
};

const updateLossDisplay = (evaluation?: { zeroOneLoss: number; crossEntropy: number }): void => {
  if (!lossValue || !bceValue) {
    return;
  }

  if (!(linearModelActive || nnModelActive) || !evaluation || drawings.length === 0) {
    lossValue.textContent = '—';
    bceValue.textContent = '—';
    return;
  }

  lossValue.textContent = evaluation.zeroOneLoss.toFixed(2);
  bceValue.textContent = evaluation.crossEntropy.toFixed(3);
};

const getCurrentParameters = (): PlaneGeometry => ({
  wx: Number(wxSlider.value),
  wy: Number(wySlider.value),
  b: Number(bSlider.value)
});

type EdgeKey = 'wx' | 'wy' | 'b';
type SelectedEdge = { key: string; el: Element } | null;
let selectedEdgeLinear: EdgeKey | null = null;
let selectedEdgeGeneric: SelectedEdge = null;

const nnWeights = new Map<string, number>();

const NN_EDGE_KEYS: string[] = [
  // Layer 1
  'L1:x->h1','L1:x->h2','L1:x->h3',
  'L1:y->h1','L1:y->h2','L1:y->h3',
  // Layer 2
  'L2:h1->h1','L2:h1->h2','L2:h1->h3',
  'L2:h2->h1','L2:h2->h2','L2:h2->h3',
  'L2:h3->h1','L2:h3->h2','L2:h3->h3',
  // Layer 3 (to output)
  'L3:h1->out','L3:h2->out','L3:h3->out'
];

const NN_BIAS_KEYS: string[] = [
  'B1:h1','B1:h2','B1:h3',
  'B2:h1','B2:h2','B2:h3',
  'B3:out'
];

const randomizeNNWeights = (scale = 0.2): void => {
  const rnd = (): number => (Math.random() - 0.5) * scale; // ~U(-scale/2, scale/2)
  NN_EDGE_KEYS.forEach((k) => nnWeights.set(k, rnd()));
  NN_BIAS_KEYS.forEach((k) => nnWeights.set(k, rnd()));
};

const initNNWeights = (): void => {
  randomizeNNWeights(0.2);
};

// Quick probe to see if the NN logit crosses zero anywhere on the canvas
const nnHasBoundary = (): boolean => {
  const cols = 20;
  const rows = 15;
  const xMin = -1, xMax = 1, yMin = -1, yMax = 1;
  const dx = (xMax - xMin) / cols;
  const dy = (yMax - yMin) / rows;
  let last = nnLogit(xMin, yMin);
  for (let i = 0; i <= cols; i += 1) {
    for (let j = 0; j <= rows; j += 1) {
      const x = xMin + i * dx;
      const y = yMin + j * dy;
      const v = nnLogit(x, y);
      if ((last > 0) !== (v > 0)) return true;
      last = v;
    }
  }
  return false;
};

// If the randomized NN has no sign change across the domain, try a few re-randomizations,
// and only as a last resort, set a simple default separator.
const ensureNNBoundary = (): void => {
  if (nnHasBoundary()) return;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    randomizeNNWeights(0.2);
    if (nnHasBoundary()) return;
  }
  // Fallback: simple separator roughly along x=0 using sigmoid hidden h1 and output
  // Keep others small random but ensure a sign change by setting output bias negative
  randomizeNNWeights(0.05);
  nnWeights.set('L1:x->h1', 2.5);
  nnWeights.set('B1:h1', 0);
  nnWeights.set('L3:h1->out', 1);
  nnWeights.set('B3:out', -0.5); // ensures z ≈ sigmoid(2.5x) - 0.5 crosses 0 near x≈0
};

const clearSelectionHighlight = (): void => {
  document.querySelectorAll('.edge.selected').forEach((el) => el.classList.remove('selected'));
  document.querySelectorAll('.node.selected').forEach((el) => el.classList.remove('selected'));
};

const setSelectedEdgeLinear = (edge: EdgeKey | null): void => {
  selectedEdgeLinear = edge;
  clearSelectionHighlight();
  if (edge) {
    const id = edge === 'wx' ? 'edge-wx' : edge === 'wy' ? 'edge-wy' : 'edge-b';
    const el = document.getElementById(id);
    if (edge === 'b') {
      const outNode = document.getElementById('linear-out-node');
      if (outNode) outNode.classList.add('selected');
    } else if (el) {
      el.classList.add('selected');
    }
  }
  if (!edge || !linearModelActive) {
    edgeSliderGroup.hidden = true;
    edgeSlider.disabled = true;
    if (edgeValue) { edgeValue.textContent = ''; edgeValue.classList.remove('value-pos','value-neg'); }
    return;
  }
  let min: number, max: number, value: number;
  if (edge === 'wx') {
    min = Number(wxSlider.min);
    max = Number(wxSlider.max);
    value = Number(wxSlider.value);
  } else if (edge === 'wy') {
    min = Number(wySlider.min);
    max = Number(wySlider.max);
    value = Number(wySlider.value);
  } else {
    min = Number(bSlider.min);
    max = Number(bSlider.max);
    value = Number(bSlider.value);
  }
  edgeSlider.min = String(min);
  edgeSlider.max = String(max);
  edgeSlider.step = 'any';
  edgeSlider.value = String(value);
  edgeValue.textContent = Number(value).toFixed(3);
  applySignClass(edgeValue, value);
  edgeSlider.disabled = !linearModelActive;
  edgeSliderGroup.hidden = false;
};

const setSelectedEdgeGeneric = (key: string | null, el?: Element | null): void => {
  selectedEdgeGeneric = key && el ? { key, el } : null;
  clearSelectionHighlight();
  if (!key || !el) {
    edgeSliderGroup.hidden = true;
    edgeSlider.disabled = true;
    if (edgeValue) { edgeValue.textContent = ''; edgeValue.classList.remove('value-pos','value-neg'); }
    return;
  }
  el.classList.add('selected');
  const value = nnWeights.has(key) ? nnWeights.get(key)! : 0;
  edgeSlider.min = String(-10);
  edgeSlider.max = String(10);
  edgeSlider.step = 'any';
  edgeSlider.value = String(value);
  edgeValue.textContent = Number(value).toFixed(3);
  applySignClass(edgeValue, value);
  edgeSlider.disabled = false;
  edgeSliderGroup.hidden = false;
};

let selectedNNBias: { key: string; el: Element } | null = null;

const setSelectedBias = (key: string | null, el?: Element | null): void => {
  selectedNNBias = key && el ? { key, el } : null;
  clearSelectionHighlight();
  if (!key || !el) {
    edgeSliderGroup.hidden = true;
    edgeSlider.disabled = true;
    if (edgeValue) { edgeValue.textContent = ''; edgeValue.classList.remove('value-pos','value-neg'); }
    return;
  }
  el.classList.add('selected');
  const value = nnWeights.has(key) ? nnWeights.get(key)! : 0;
  edgeSlider.min = String(-5);
  edgeSlider.max = String(5);
  edgeSlider.step = 'any';
  edgeSlider.value = String(value);
  edgeValue.textContent = Number(value).toFixed(3);
  applySignClass(edgeValue, value);
  edgeSlider.disabled = false;
  edgeSliderGroup.hidden = false;
};

// ---------------- NN optimization (SGD on BCE with sigmoid output) ----------------
const runNNGradientDescent = (iterations: number): void => {
  if (!nnModelActive || drawings.length === 0) return;
  const lr = Math.max(getStepSize(), 1e-6);

  for (let iter = 0; iter < iterations; iter += 1) {
    // Accumulators
    const grad = new Map<string, number>();
    const addg = (k: string, v: number) => grad.set(k, (grad.get(k) ?? 0) + v);

    drawings.forEach(({ symbol, x, y }) => {
      const t = symbol === 'O' ? 1 : 0;

      // Forward pass
      const a1_h1 = (nnWeights.get('L1:x->h1') ?? 0) * x + (nnWeights.get('L1:y->h1') ?? 0) * y + (nnWeights.get('B1:h1') ?? 0);
      const a1_h2 = (nnWeights.get('L1:x->h2') ?? 0) * x + (nnWeights.get('L1:y->h2') ?? 0) * y + (nnWeights.get('B1:h2') ?? 0);
      const a1_h3 = (nnWeights.get('L1:x->h3') ?? 0) * x + (nnWeights.get('L1:y->h3') ?? 0) * y + (nnWeights.get('B1:h3') ?? 0);
      const h1 = sigmoid(a1_h1);
      const h2 = sigmoid(a1_h2);
      const h3 = sigmoid(a1_h3);

      const a2_g1 = (nnWeights.get('L2:h1->h1') ?? 0) * h1 + (nnWeights.get('L2:h2->h1') ?? 0) * h2 + (nnWeights.get('L2:h3->h1') ?? 0) * h3 + (nnWeights.get('B2:h1') ?? 0);
      const a2_g2 = (nnWeights.get('L2:h1->h2') ?? 0) * h1 + (nnWeights.get('L2:h2->h2') ?? 0) * h2 + (nnWeights.get('L2:h3->h2') ?? 0) * h3 + (nnWeights.get('B2:h2') ?? 0);
      const a2_g3 = (nnWeights.get('L2:h1->h3') ?? 0) * h1 + (nnWeights.get('L2:h2->h3') ?? 0) * h2 + (nnWeights.get('L2:h3->h3') ?? 0) * h3 + (nnWeights.get('B2:h3') ?? 0);
      const g1 = sigmoid(a2_g1);
      const g2 = sigmoid(a2_g2);
      const g3 = sigmoid(a2_g3);

      const z = (nnWeights.get('L3:h1->out') ?? 0) * g1 + (nnWeights.get('L3:h2->out') ?? 0) * g2 + (nnWeights.get('L3:h3->out') ?? 0) * g3 + (nnWeights.get('B3:out') ?? 0);
      const p = 1 / (1 + Math.exp(-z));

      // Backward pass
      const dz = p - t; // dL/dz
      addg('L3:h1->out', dz * g1);
      addg('L3:h2->out', dz * g2);
      addg('L3:h3->out', dz * g3);
      addg('B3:out', dz);

      const dg1 = dz * (nnWeights.get('L3:h1->out') ?? 0);
      const dg2 = dz * (nnWeights.get('L3:h2->out') ?? 0);
      const dg3 = dz * (nnWeights.get('L3:h3->out') ?? 0);

      const da2_g1 = dg1 * g1 * (1 - g1);
      const da2_g2 = dg2 * g2 * (1 - g2);
      const da2_g3 = dg3 * g3 * (1 - g3);

      addg('L2:h1->h1', da2_g1 * h1);
      addg('L2:h2->h1', da2_g1 * h2);
      addg('L2:h3->h1', da2_g1 * h3);
      addg('B2:h1', da2_g1);

      addg('L2:h1->h2', da2_g2 * h1);
      addg('L2:h2->h2', da2_g2 * h2);
      addg('L2:h3->h2', da2_g2 * h3);
      addg('B2:h2', da2_g2);

      addg('L2:h1->h3', da2_g3 * h1);
      addg('L2:h2->h3', da2_g3 * h2);
      addg('L2:h3->h3', da2_g3 * h3);
      addg('B2:h3', da2_g3);

      const dh1 = da2_g1 * (nnWeights.get('L2:h1->h1') ?? 0) + da2_g2 * (nnWeights.get('L2:h1->h2') ?? 0) + da2_g3 * (nnWeights.get('L2:h1->h3') ?? 0);
      const dh2 = da2_g1 * (nnWeights.get('L2:h2->h1') ?? 0) + da2_g2 * (nnWeights.get('L2:h2->h2') ?? 0) + da2_g3 * (nnWeights.get('L2:h2->h3') ?? 0);
      const dh3 = da2_g1 * (nnWeights.get('L2:h3->h1') ?? 0) + da2_g2 * (nnWeights.get('L2:h3->h2') ?? 0) + da2_g3 * (nnWeights.get('L2:h3->h3') ?? 0);

      const da1_h1 = dh1 * h1 * (1 - h1);
      const da1_h2 = dh2 * h2 * (1 - h2);
      const da1_h3 = dh3 * h3 * (1 - h3);

      addg('L1:x->h1', da1_h1 * x);
      addg('L1:y->h1', da1_h1 * y);
      addg('B1:h1', da1_h1);

      addg('L1:x->h2', da1_h2 * x);
      addg('L1:y->h2', da1_h2 * y);
      addg('B1:h2', da1_h2);

      addg('L1:x->h3', da1_h3 * x);
      addg('L1:y->h3', da1_h3 * y);
      addg('B1:h3', da1_h3);
    });

    // Average gradients and update
    const n = Math.max(drawings.length, 1);
    const clampEdge = (v: number) => Math.max(-10, Math.min(10, v));
    const clampBias = (v: number) => Math.max(-5, Math.min(5, v));
    NN_EDGE_KEYS.forEach((k) => {
      const g = (grad.get(k) ?? 0) / n;
      nnWeights.set(k, clampEdge((nnWeights.get(k) ?? 0) - lr * g));
    });
    NN_BIAS_KEYS.forEach((k) => {
      const g = (grad.get(k) ?? 0) / n;
      nnWeights.set(k, clampBias((nnWeights.get(k) ?? 0) - lr * g));
    });
  }

  redrawScene();
  updateNNEdgeColors();
};

const computePlane = (params: PlaneGeometry): PlaneGeometry => ({ wx: params.wx, wy: params.wy, b: params.b });

const snapToStep = (value: number, min: number, step: number): number => {
  if (!Number.isFinite(step) || step <= 0) {
    return value;
  }
  const origin = Number.isFinite(min) ? min : 0;
  return origin + Math.round((value - origin) / step) * step;
};

const resizeCanvas = (): void => {
  dimensions.dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  dimensions.width = rect.width;
  dimensions.height = rect.height;

  canvas.width = Math.round(rect.width * dimensions.dpr);
  canvas.height = Math.round(rect.height * dimensions.dpr);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(dimensions.dpr, dimensions.dpr);
};

const drawBackground = (): void => {
  ctx.fillStyle = '#1c1f2b';
  ctx.fillRect(0, 0, dimensions.width, dimensions.height);
};

// Classification region shading
const drawClassificationRegions = (deltaFn: (x: number, y: number) => number): void => {
  const cols = 96;
  const rows = 72;
  const xMin = -1;
  const xMax = 1;
  const yMin = -1;
  const yMax = 1;
  const dx = (xMax - xMin) / cols;
  const dy = (yMax - yMin) / rows;
  for (let i = 0; i < cols; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const x0 = xMin + i * dx;
      const y0 = yMin + j * dy;
      const x1 = xMin + (i + 1) * dx;
      const y1 = yMin + (j + 1) * dy;
      const v = deltaFn((x0 + x1) * 0.5, (y0 + y1) * 0.5);
      // Blue-ish for X (class 0), Yellow-ish for O (class 1)
      ctx.fillStyle = v >= 0 ? 'rgba(253, 230, 138, 0.10)' : 'rgba(96, 165, 250, 0.10)';
      const a = toCanvasCoordinates(x0, y0);
      const b = toCanvasCoordinates(x1, y1);
      const left = Math.min(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const width = Math.abs(b.x - a.x);
      const height = Math.abs(b.y - a.y);
      ctx.fillRect(left, top, width, height);
    }
  }
};

const drawLinearModel = (line: PlaneGeometry): void => {
  const { wx, wy, b } = line;
  const intersections: Array<{ x: number; y: number }> = [];

  if (Math.abs(wy) > 1e-8) {
    const yAtLeft = (-b - wx * -1) / wy;
    if (yAtLeft >= -1 && yAtLeft <= 1) {
      intersections.push({ x: -1, y: yAtLeft });
    }
    const yAtRight = (-b - wx * 1) / wy;
    if (yAtRight >= -1 && yAtRight <= 1) {
      intersections.push({ x: 1, y: yAtRight });
    }
  }

  if (Math.abs(wx) > 1e-8) {
    const xAtBottom = (-b - wy * -1) / wx;
    if (xAtBottom >= -1 && xAtBottom <= 1) {
      intersections.push({ x: xAtBottom, y: -1 });
    }
    const xAtTop = (-b - wy * 1) / wx;
    if (xAtTop >= -1 && xAtTop <= 1) {
      intersections.push({ x: xAtTop, y: 1 });
    }
  }

  const uniquePoints = intersections.reduce<Array<{ x: number; y: number }>>((acc, point) => {
    const key = `${point.x.toFixed(4)}:${point.y.toFixed(4)}`;
    if (!acc.some((existing) => `${existing.x.toFixed(4)}:${existing.y.toFixed(4)}` === key)) {
      acc.push(point);
    }
    return acc;
  }, []);

  if (uniquePoints.length < 2) {
    return;
  }

  uniquePoints.sort((a, b) => a.x - b.x || a.y - b.y);

  const start = toCanvasCoordinates(uniquePoints[0].x, uniquePoints[0].y);
  const end = toCanvasCoordinates(uniquePoints[uniquePoints.length - 1].x, uniquePoints[uniquePoints.length - 1].y);

  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
};

type DeltaFn = (x: number, y: number) => number;

const getSymbolColor = (drawing: Drawing, line?: PlaneGeometry, deltaFn?: DeltaFn): string => {
  const baseColor = drawing.symbol === 'X' ? '#fef08a' : '#fca5a5';
  if ((linearModelActive && !line) || (!linearModelActive && !deltaFn)) {
    return baseColor;
  }

  let delta: number;
  if (line) {
    const { wx, wy, b } = line;
    delta = wx * drawing.x + wy * drawing.y + b;
  } else if (deltaFn) {
    delta = deltaFn(drawing.x, drawing.y);
  } else {
    return baseColor;
  }
  const onLineThreshold = (1.5 * 2) / (dimensions.height || 1);

  if (Math.abs(delta) <= onLineThreshold) {
    return '#facc15'; // golden highlight for points on the decision boundary
  }

  const isAboveLine = delta > 0;
  const correctColor = '#4ade80';
  const incorrectColor = '#f87171';

  if (drawing.symbol === 'X') {
    return isAboveLine ? incorrectColor : correctColor;
  }

  // O is opposite of X
  return isAboveLine ? correctColor : incorrectColor;
};

const drawSymbol = (drawing: Drawing, line?: PlaneGeometry, deltaFn?: DeltaFn): void => {
  const { symbol, x, y } = drawing;
  const canvasPoint = toCanvasCoordinates(x, y);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = getSymbolColor(drawing, line, deltaFn);

  if (symbol === 'X') {
    ctx.beginPath();
    ctx.moveTo(canvasPoint.x - symbolRadius, canvasPoint.y - symbolRadius);
    ctx.lineTo(canvasPoint.x + symbolRadius, canvasPoint.y + symbolRadius);
    ctx.moveTo(canvasPoint.x + symbolRadius, canvasPoint.y - symbolRadius);
    ctx.lineTo(canvasPoint.x - symbolRadius, canvasPoint.y + symbolRadius);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(canvasPoint.x, canvasPoint.y, symbolRadius, 0, Math.PI * 2);
    ctx.stroke();
  }

};

const updateOptimizeAvailability = (): void => {
  const buttonsDisabled = !((linearModelActive || nnModelActive) && drawings.length > 0);
  // Keep disabled while animating to avoid re-enables from redraws
  optimizeStepButton.disabled = optimizingAnimation ? true : buttonsDisabled;
  optimizeButton.disabled = optimizingAnimation ? true : buttonsDisabled;
  // Allow adjusting step size for both models
  stepSizeSlider.disabled = !(linearModelActive || nnModelActive);
  // contextual slider enabled if any selection exists (edge or bias)
  edgeSlider.disabled = !(!!selectedEdgeLinear || !!selectedEdgeGeneric || !!selectedNNBias);
};

// ---------------- NN decision boundary (sigmoid hidden units) ----------------
const sigmoid = (v: number): number => 1 / (1 + Math.exp(-v));

const nnLogit = (x: number, y: number): number => {
  // Layer 1: h1, h2, h3
  const h1 = sigmoid(
    (nnWeights.get('L1:x->h1') ?? 0) * x +
      (nnWeights.get('L1:y->h1') ?? 0) * y +
      (nnWeights.get('B1:h1') ?? 0)
  );
  const h2 = sigmoid(
    (nnWeights.get('L1:x->h2') ?? 0) * x +
      (nnWeights.get('L1:y->h2') ?? 0) * y +
      (nnWeights.get('B1:h2') ?? 0)
  );
  const h3 = sigmoid(
    (nnWeights.get('L1:x->h3') ?? 0) * x +
      (nnWeights.get('L1:y->h3') ?? 0) * y +
      (nnWeights.get('B1:h3') ?? 0)
  );

  // Layer 2: three hidden nodes
  const g1 = sigmoid(
    (nnWeights.get('L2:h1->h1') ?? 0) * h1 +
      (nnWeights.get('L2:h2->h1') ?? 0) * h2 +
      (nnWeights.get('L2:h3->h1') ?? 0) * h3 +
      (nnWeights.get('B2:h1') ?? 0)
  );
  const g2 = sigmoid(
    (nnWeights.get('L2:h1->h2') ?? 0) * h1 +
      (nnWeights.get('L2:h2->h2') ?? 0) * h2 +
      (nnWeights.get('L2:h3->h2') ?? 0) * h3 +
      (nnWeights.get('B2:h2') ?? 0)
  );
  const g3 = sigmoid(
    (nnWeights.get('L2:h1->h3') ?? 0) * h1 +
      (nnWeights.get('L2:h2->h3') ?? 0) * h2 +
      (nnWeights.get('L2:h3->h3') ?? 0) * h3 +
      (nnWeights.get('B2:h3') ?? 0)
  );

  // Output logit (no bias)
  const z =
    (nnWeights.get('L3:h1->out') ?? 0) * g1 +
    (nnWeights.get('L3:h2->out') ?? 0) * g2 +
    (nnWeights.get('L3:h3->out') ?? 0) * g3 +
    (nnWeights.get('B3:out') ?? 0);
  return z;
};

const drawNNDecisionBoundary = (): void => {
  const cols = 96;
  const rows = 72;
  const xMin = -1;
  const xMax = 1;
  const yMin = -1;
  const yMax = 1;
  const dx = (xMax - xMin) / cols;
  const dy = (yMax - yMin) / rows;

  ctx.strokeStyle = '#f97316';
  ctx.lineWidth = 2.5;

  const interp = (x1: number, y1: number, v1: number, x2: number, y2: number, v2: number) => {
    const denom = v1 - v2;
    const t = Math.abs(denom) < 1e-12 ? 0.5 : v1 / denom;
    return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) };
  };

  for (let i = 0; i < cols; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const x0 = xMin + i * dx;
      const y0 = yMin + j * dy;
      const x1 = xMin + (i + 1) * dx;
      const y1 = yMin + (j + 1) * dy;

      // Corner values: bl(v00), br(v10), tr(v11), tl(v01)
      const v_bl = nnLogit(x0, y0);
      const v_br = nnLogit(x1, y0);
      const v_tr = nnLogit(x1, y1);
      const v_tl = nnLogit(x0, y1);

      // Determine intersections along edges where sign changes
      const pts: Array<{ x: number; y: number }> = [];

      const s = (a: number, b: number) => (a === 0 || b === 0 ? (a === 0 && b === 0 ? 0 : 1) : (a > 0) !== (b > 0) ? 1 : 0);
      // bottom edge: (x0,y0)-(x1,y0)
      if (s(v_bl, v_br)) pts.push(interp(x0, y0, v_bl, x1, y0, v_br));
      // right edge: (x1,y0)-(x1,y1)
      if (s(v_br, v_tr)) pts.push(interp(x1, y0, v_br, x1, y1, v_tr));
      // top edge: (x0,y1)-(x1,y1)
      if (s(v_tl, v_tr)) pts.push(interp(x0, y1, v_tl, x1, y1, v_tr));
      // left edge: (x0,y0)-(x0,y1)
      if (s(v_bl, v_tl)) pts.push(interp(x0, y0, v_bl, x0, y1, v_tl));

      if (pts.length === 2) {
        const a = toCanvasCoordinates(pts[0].x, pts[0].y);
        const b = toCanvasCoordinates(pts[1].x, pts[1].y);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else if (pts.length === 4) {
        // Ambiguous case: draw two segments pairing closest points
        const a = toCanvasCoordinates(pts[0].x, pts[0].y);
        const b = toCanvasCoordinates(pts[1].x, pts[1].y);
        const c = toCanvasCoordinates(pts[2].x, pts[2].y);
        const d = toCanvasCoordinates(pts[3].x, pts[3].y);
        // Pair (a-b) and (c-d)
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }
    }
  }
};

const evaluateNN = (): { zeroOneLoss: number; crossEntropy: number } => {
  if (drawings.length === 0) return { zeroOneLoss: 0, crossEntropy: 0 };
  const epsilon = EPSILON;
  let incorrect = 0;
  let crossEntropySum = 0;
  drawings.forEach(({ symbol, x, y }) => {
    const z = nnLogit(x, y);
    const p = 1 / (1 + Math.exp(-z));
    const target = symbol === 'O' ? 1 : 0;
    const clamped = Math.min(Math.max(p, epsilon), 1 - epsilon);
    crossEntropySum += -(target * Math.log(clamped) + (1 - target) * Math.log(1 - clamped));
    const predicted = p >= 0.5 ? 'O' : 'X';
    if (predicted !== symbol) incorrect += 1;
  });
  const n = drawings.length;
  return { zeroOneLoss: incorrect / n, crossEntropy: crossEntropySum / n };
};

const redrawScene = (): void => {
  const params = getCurrentParameters();
  const line = linearModelActive ? computePlane(params) : undefined;
  const evaluation = drawings.length > 0 ? (linearModelActive ? evaluateModel(params.wx, params.wy, params.b) : nnModelActive ? evaluateNN() : undefined) : undefined;

  ctx.clearRect(0, 0, dimensions.width, dimensions.height);
  drawBackground();
  // region shading for active model
  if (linearModelActive && line) {
    drawClassificationRegions((x, y) => line.wx * x + line.wy * y + line.b);
  } else if (nnModelActive) {
    drawClassificationRegions(nnLogit);
  }
  if (line) {
    drawLinearModel(line);
  } else if (nnModelActive) {
    drawNNDecisionBoundary();
  }
  const deltaFn = nnModelActive ? nnLogit : undefined;
  drawings.forEach((drawing) => drawSymbol(drawing, line, deltaFn));
  updateLossDisplay(evaluation);
  updateOptimizeAvailability();
};

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

const getPointerPosition = (event: PointerEvent | MouseEvent): { x: number; y: number } => {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top
  };
};

const normalizeCanvasPoint = (x: number, y: number): { x: number; y: number } => {
  const width = dimensions.width || 1;
  const height = dimensions.height || 1;
  const normalizedX = (x / width) * 2 - 1;
  const normalizedY = 1 - (y / height) * 2;
  return { x: normalizedX, y: normalizedY };
};

const clampNormalizedPoint = (x: number, y: number): { x: number; y: number } => {
  const width = dimensions.width || 1;
  const height = dimensions.height || 1;
  const marginX = Math.min(((symbolRadius + 8) * 2) / width, 0.99);
  const marginY = Math.min(((symbolRadius + 8) * 2) / height, 0.99);
  const minX = -1 + marginX;
  const maxX = 1 - marginX;
  const minY = -1 + marginY;
  const maxY = 1 - marginY;
  return {
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, maxY)
  };
};

const toCanvasCoordinates = (x: number, y: number): { x: number; y: number } => {
  const width = dimensions.width || 1;
  const height = dimensions.height || 1;
  return {
    x: ((x + 1) * 0.5) * width,
    y: ((1 - y) * 0.5) * height
  };
};

const getNormalizedPointFromEvent = (event: PointerEvent | MouseEvent): { x: number; y: number } => {
  const { x, y } = getPointerPosition(event);
  const normalized = normalizeCanvasPoint(x, y);
  return clampNormalizedPoint(normalized.x, normalized.y);
};

const handleCanvasClick = (event: MouseEvent): void => {
  if (suppressNextClick) {
    suppressNextClick = false;
    return;
  }

  const { x, y } = getNormalizedPointFromEvent(event);
  drawings.push({ symbol: selectedSymbol, x, y });
  redrawScene();
};

const findDrawingAtPosition = (x: number, y: number): Drawing | undefined => {
  for (let i = drawings.length - 1; i >= 0; i -= 1) {
    const drawing = drawings[i];
    const canvasPosition = toCanvasCoordinates(drawing.x, drawing.y);
    const dx = x - canvasPosition.x;
    const dy = y - canvasPosition.y;
    if (Math.hypot(dx, dy) <= hitRadius) {
      return drawing;
    }
  }
  return undefined;
};

const handlePointerDown = (event: PointerEvent): void => {
  const { x, y } = getPointerPosition(event);
  const drawing = findDrawingAtPosition(x, y);

  if (drawing) {
    suppressNextClick = true;
    draggingState = { drawing, pointerId: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  } else {
    suppressNextClick = false;
  }
};

const handlePointerMove = (event: PointerEvent): void => {
  if (!draggingState || draggingState.pointerId !== event.pointerId) {
    return;
  }

  const normalized = getNormalizedPointFromEvent(event);
  draggingState.drawing.x = normalized.x;
  draggingState.drawing.y = normalized.y;
  redrawScene();
};

const endDrag = (event: PointerEvent): void => {
  if (!draggingState || draggingState.pointerId !== event.pointerId) {
    return;
  }

  canvas.releasePointerCapture(event.pointerId);
  draggingState = null;
  suppressNextClick = true;
  redrawScene();
};

const handlePointerUp = (event: PointerEvent): void => {
  endDrag(event);
};

const handlePointerCancel = (event: PointerEvent): void => {
  endDrag(event);
};

interface GradientOptions {}

const applyBounds = (value: number, min: number, max: number): number => {
  let result = value;
  if (Number.isFinite(min)) {
    result = Math.max(result, min);
  }
  if (Number.isFinite(max)) {
    result = Math.min(result, max);
  }
  return result;
};

const runGradientDescent = (iterations: number, _options: GradientOptions = {}): void => {

  if (!linearModelActive || drawings.length === 0) {
    return;
  }

  let { wx, wy, b } = getCurrentParameters();
  const learningRate = Math.max(getStepSize(), 1e-6);

  const wxMin = Number(wxSlider.min);
  const wxMax = Number(wxSlider.max);
  const wyMin = Number(wySlider.min);
  const wyMax = Number(wySlider.max);
  const bMin = Number(bSlider.min);
  const bMax = Number(bSlider.max);

  let evaluation = evaluateModel(wx, wy, b);

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const nextWx = applyBounds(wx - learningRate * evaluation.gradWx, wxMin, wxMax);
    const nextWy = applyBounds(wy - learningRate * evaluation.gradWy, wyMin, wyMax);
    const nextB = applyBounds(b - learningRate * evaluation.gradB, bMin, bMax);
    wx = nextWx;
    wy = nextWy;
    b = nextB;
    evaluation = evaluateModel(wx, wy, b);
    if (evaluation.gradientNorm < 1e-10) break;
  }

  const wxStepRaw = Number(wxSlider.step);
  const wyStepRaw = Number(wySlider.step);
  const bStepRaw = Number(bSlider.step);
  const wxStep = Number.isFinite(wxStepRaw) && wxStepRaw > 0 ? wxStepRaw : 0;
  const wyStep = Number.isFinite(wyStepRaw) && wyStepRaw > 0 ? wyStepRaw : 0;
  const bStep = Number.isFinite(bStepRaw) && bStepRaw > 0 ? bStepRaw : 0;

  wx = snapToStep(wx, wxMin, wxStep);
  wy = snapToStep(wy, wyMin, wyStep);
  b = snapToStep(b, bMin, bStep);

  wxSlider.value = String(wx);
  wySlider.value = String(wy);
  bSlider.value = String(b);

  updateSliderValueLabels();
  redrawScene();
  updateLinearEdgeColors();
};

const handleOptimizationStep = (): void => {
  if (linearModelActive) {
    runGradientDescent(1);
  } else if (nnModelActive) {
    runNNGradientDescent(1);
  }
};

let optimizingAnimation = false;

const handleOptimize = (): void => {
  if (!(linearModelActive || nnModelActive)) return;
  // If animate is unchecked, perform 1000 steps immediately
  if (!animateCheckbox.checked) {
    // Provide visible feedback even for instant runs
    optimizeButton.classList.add('busy');
    try {
      if (linearModelActive) runGradientDescent(1000);
      else if (nnModelActive) runNNGradientDescent(1000);
    } finally {
      optimizeButton.classList.remove('busy');
      updateOptimizeAvailability();
    }
    return;
  }

  if (optimizingAnimation) return; // prevent concurrent animations
  optimizingAnimation = true;
  let remaining = 1000;

  // Disable action buttons while animating
  optimizeButton.disabled = true;
  optimizeStepButton.disabled = true;
  // Highlight optimize button while running
  optimizeButton.classList.add('busy');

  const tick = (): void => {
    if (!(linearModelActive || nnModelActive)) {
      optimizingAnimation = false;
      optimizeButton.classList.remove('busy');
      updateOptimizeAvailability();
      return;
    }
    if (remaining <= 0) {
      optimizingAnimation = false;
      optimizeButton.classList.remove('busy');
      updateOptimizeAvailability();
      return;
    }

    // Execute one step and schedule next frame
    if (linearModelActive) runGradientDescent(1);
    else if (nnModelActive) runNNGradientDescent(1);
    remaining -= 1;

    // If user unchecks animation mid-way, finish instantly
    if (!animateCheckbox.checked && remaining > 0) {
      if (linearModelActive) runGradientDescent(remaining);
      else if (nnModelActive) runNNGradientDescent(remaining);
      remaining = 0;
    }

    if (remaining > 0) {
      // Schedule next frame; also set a timeout fallback
      requestAnimationFrame(tick);
      setTimeout(() => { if (optimizingAnimation) tick(); }, 100);
    } else {
      optimizingAnimation = false;
      optimizeButton.classList.remove('busy');
      updateOptimizeAvailability();
    }
  };

  requestAnimationFrame(tick);
};

let nnModelActive = false;

const setActiveModel = (mode: 'linear' | 'nn' | 'none'): void => {
  linearModelActive = mode === 'linear';
  nnModelActive = mode === 'nn';

  // Button states
  linearModelButton.classList.toggle('active', linearModelActive);
  nnModelButton.classList.toggle('active', nnModelActive);

  // Diagram visibility (exactly one visible)
  if (linearSvg) {
    if (linearModelActive) linearSvg.removeAttribute('hidden'); else linearSvg.setAttribute('hidden', '');
  }
  if (nnSvg) {
    if (nnModelActive) nnSvg.removeAttribute('hidden'); else nnSvg.setAttribute('hidden', '');
  }

  // Sliders enabled only for linear
  wxSlider.disabled = !linearModelActive;
  wySlider.disabled = !linearModelActive;
  bSlider.disabled = !linearModelActive;

  // Clear selection and contextual slider when switching models
  setSelectedEdgeLinear(null);
  setSelectedEdgeGeneric(null);

  updateSliderValueLabels();
  redrawScene();
  updateLinearEdgeColors();
};

const handleLinearModelChange = (): void => {
  updateSliderValueLabels();
  if (linearModelActive) {
    redrawScene();
  }
  updateLinearEdgeColors();
};

canvas.addEventListener('click', handleCanvasClick);
canvas.addEventListener('pointerdown', handlePointerDown);
canvas.addEventListener('pointermove', handlePointerMove);
canvas.addEventListener('pointerup', handlePointerUp);
canvas.addEventListener('pointercancel', handlePointerCancel);
linearModelButton.addEventListener('click', () => {
  setActiveModel(linearModelActive ? 'none' : 'linear');
  updateLinearEdgeColors();
});
wxSlider.addEventListener('input', handleLinearModelChange);
wySlider.addEventListener('input', handleLinearModelChange);
bSlider.addEventListener('input', handleLinearModelChange);
nnModelButton.addEventListener('click', () => {
  // toggle behavior: deselect if already active
  if (nnModelActive) {
    setActiveModel('none');
  } else {
    ensureNNBoundary();
    setActiveModel('nn');
    redrawScene();
    updateNNEdgeColors();
  }
});
// Contextual slider changes propagate to hidden legacy sliders
edgeSlider.addEventListener('input', () => {
  const value = edgeSlider.value;
  if (selectedEdgeLinear) {
    if (selectedEdgeLinear === 'wx') wxSlider.value = value;
    else if (selectedEdgeLinear === 'wy') wySlider.value = value;
    else bSlider.value = value;
    updateSliderValueLabels();
    handleLinearModelChange();
  } else if (selectedEdgeGeneric) {
    nnWeights.set(selectedEdgeGeneric.key, Number(value));
    edgeValue.textContent = Number(value).toFixed(3);
    redrawScene();
    updateNNEdgeColors();
    applySignClass(edgeValue, Number(value));
  } else if (selectedNNBias) {
    nnWeights.set(selectedNNBias.key, Number(value));
    edgeValue.textContent = Number(value).toFixed(3);
    redrawScene();
    applySignClass(edgeValue, Number(value));
  }
});
  stepSizeSlider.addEventListener('input', updateStepSizeLabel);
  optimizeStepButton.addEventListener('click', handleOptimizationStep);
  optimizeButton.addEventListener('click', handleOptimize);
  resetButton.addEventListener('click', () => {
  if (linearModelActive) {
    wxSlider.value = '0';
    wySlider.value = '1';
    bSlider.value = '0';
    // keep selection but update displayed value if slider open
    if (selectedEdgeLinear) setSelectedEdgeLinear(selectedEdgeLinear);
    updateLinearEdgeColors();
  } else if (nnModelActive) {
    // Reinitialize NN weights and biases, and clear any NN selections
    randomizeNNWeights(0.2);
    ensureNNBoundary();
    setSelectedEdgeGeneric(null);
    setSelectedBias(null);
    updateNNEdgeColors();
  }
  updateSliderValueLabels();
  updateStepSizeLabel();
  redrawScene();
  });

// Initialize layout.
applySelectionState(controlButtons[0]);
updateSliderValueLabels();
updateStepSizeLabel();
resizeCanvas();
redrawScene();
window.addEventListener('resize', () => {
  resizeCanvas();
  redrawScene();
});

// Start with no model selected; only points are shown
setActiveModel('none');

// Initialize NN weights with small random values once
initNNWeights();
ensureNNBoundary();
updateNNEdgeColors();

// Wire up SVG edge clicks
(['edge-wx','edge-wy'] as const).forEach((id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('click', () => {
    const edge = id === 'edge-wx' ? 'wx' : id === 'edge-wy' ? 'wy' : 'b';
    // Toggle off if clicking the already-selected edge
    if (selectedEdgeLinear === edge) {
      setSelectedEdgeLinear(null);
    } else {
      setSelectedEdgeLinear(edge);
    }
  });
});

// Linear output node click adjusts bias (b)
const linearOutNode = document.getElementById('linear-out-node');
if (linearOutNode) {
  linearOutNode.addEventListener('click', () => {
    const edge: EdgeKey = 'b';
    if (selectedEdgeLinear === edge) setSelectedEdgeLinear(null);
    else setSelectedEdgeLinear(edge);
  });
}

// Wire up NN SVG edge clicks (toggle selection)
if (nnSvg) {
  nnSvg.querySelectorAll('line[data-edge]').forEach((el) => {
    el.addEventListener('click', () => {
      // selecting an edge clears any node bias selection
      selectedNNBias = null;
      const key = (el as HTMLElement).getAttribute('data-edge')!;
      if (selectedEdgeGeneric && selectedEdgeGeneric.key === key) {
        setSelectedEdgeGeneric(null);
      } else {
        setSelectedEdgeGeneric(key, el);
      }
    });
  });
  // Wire up bias node clicks
  nnSvg.querySelectorAll('circle[data-bias]').forEach((el) => {
    el.addEventListener('click', () => {
      // selecting a node bias clears any edge selection
      selectedEdgeGeneric = null;
      const key = (el as HTMLElement).getAttribute('data-bias')!;
      if (selectedNNBias && selectedNNBias.key === key) {
        setSelectedBias(null);
      } else {
        setSelectedBias(key, el);
      }
    });
  });
}

// Clear points modal behavior
const openModal = (): void => {
  modalBackdrop.removeAttribute('hidden');
  confirmModal.removeAttribute('hidden');
};

const closeModal = (): void => {
  modalBackdrop.setAttribute('hidden', '');
  confirmModal.setAttribute('hidden', '');
};

clearPointsButton.addEventListener('click', openModal);
cancelClearBtn.addEventListener('click', closeModal);
modalBackdrop.addEventListener('click', closeModal);
confirmClearBtn.addEventListener('click', () => {
  drawings.length = 0;
  closeModal();
  redrawScene();
});

// ---------------- Save / Load Canvas ----------------
type SavedCanvas = {
  version: 1;
  points: { symbol: SymbolType; x: number; y: number }[];
  model?:
    | { type: 'linear'; params: PlaneGeometry; learningRate: number; animate: boolean }
    | {
        type: 'nn';
        weights: Record<string, number>;
        learningRate: number;
        animate: boolean;
      };
};

const buildSavePayload = (): SavedCanvas => {
  const payload: SavedCanvas = {
    version: 1 as const,
    points: drawings.map((d) => ({ symbol: d.symbol, x: d.x, y: d.y }))
  };
  if (linearModelActive) {
    const { wx, wy, b } = getCurrentParameters();
    payload.model = {
      type: 'linear',
      params: { wx, wy, b },
      learningRate: getStepSize(),
      animate: !!animateCheckbox.checked
    };
  } else if (nnModelActive) {
    const weights: Record<string, number> = {};
    [...NN_EDGE_KEYS, ...NN_BIAS_KEYS].forEach((k) => {
      weights[k] = nnWeights.get(k) ?? 0;
    });
    payload.model = {
      type: 'nn',
      weights,
      learningRate: getStepSize(),
      animate: !!animateCheckbox.checked
    };
  }
  return payload;
};

const triggerDownload = (filename: string, data: string): void => {
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

saveCanvasButton.addEventListener('click', () => {
  const payload = buildSavePayload();
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  triggerDownload(`canvas-${ts}.json`, JSON.stringify(payload, null, 2));
});

const applyLoadedPayload = (payload: SavedCanvas): void => {
  // Load points
  drawings.length = 0;
  payload.points.forEach((p) => drawings.push({ symbol: p.symbol, x: p.x, y: p.y }));

  // Load model
  if (!payload.model) {
    setActiveModel('none');
  } else if (payload.model.type === 'linear') {
    setActiveModel('linear');
    wxSlider.value = String(payload.model.params.wx);
    wySlider.value = String(payload.model.params.wy);
    bSlider.value = String(payload.model.params.b);
    stepSizeSlider.value = String(payload.model.learningRate);
    animateCheckbox.checked = !!payload.model.animate;
    updateSliderValueLabels();
    updateStepSizeLabel();
    updateLinearEdgeColors();
  } else if (payload.model.type === 'nn') {
    setActiveModel('nn');
    // Apply weights
    const weights = (payload.model as Extract<SavedCanvas['model'], { type: 'nn' }>).weights;
    [...NN_EDGE_KEYS, ...NN_BIAS_KEYS].forEach((k) => {
      nnWeights.set(k, weights[k] ?? 0);
    });
    stepSizeSlider.value = String(payload.model.learningRate);
    animateCheckbox.checked = !!payload.model.animate;
    updateStepSizeLabel();
    updateNNEdgeColors();
  }
  redrawScene();
};

loadCanvasButton.addEventListener('click', () => {
  loadFileInput.value = '';
  loadFileInput.click();
});

loadFileInput.addEventListener('change', () => {
  const file = loadFileInput.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      if (!data || data.version !== 1 || !Array.isArray(data.points)) {
        throw new Error('Invalid file format');
      }
      applyLoadedPayload(data as SavedCanvas);
    } catch (err) {
      // eslint-disable-next-line no-alert
      alert('Failed to load canvas: ' + (err as Error).message);
    }
  };
  reader.onerror = () => {
    // eslint-disable-next-line no-alert
    alert('Failed to read file');
  };
  reader.readAsText(file);
});
