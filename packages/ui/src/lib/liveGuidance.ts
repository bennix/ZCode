import { WAVE_RATE, type ZCodeLiveTarget } from "@zcode/shared";

export const SILENCE_MS = 5000;

// 只以收到的音频为时钟。后台窗口的定时器可能被节流，不能用它判断用户是否停顿。
export class SpeechGate {
  private blocks: Float32Array[] = [];
  private voiced = 0;
  private quietSamples = 0;
  private quietBlocks = 0;
  private discarding = false;
  private length = 0;
  level = 0;
  get speaking() {
    return this.voiced > 0;
  }
  get silenceMs() {
    return this.voiced >= 3 ? (this.quietSamples * 1000) / WAVE_RATE : 0;
  }
  push(
    block: Float32Array,
    stream?: (samples: Float32Array) => void,
  ): Float32Array | "final" | "long" | null {
    if (!block.length) return null;
    let power = 0;
    for (const value of block) power += value * value;
    this.level = Math.sqrt(power / block.length);
    const audible = this.level > 0.012;
    // 超长句只拒绝本句。等到真正断句后再收下一句，避免尾段被当成独立指令。
    if (this.discarding) {
      this.quietSamples = audible ? 0 : this.quietSamples + block.length;
      if (this.quietSamples * 1000 > SILENCE_MS * WAVE_RATE) {
        this.discarding = false;
        this.quietSamples = 0;
      }
      return null;
    }
    // 本地推理已消费的块无需再整句拼接；稀疏噪声不能积攒数秒音频，挤满串行队列。
    if (!stream || this.voiced < 3) {
      this.blocks.push(block.slice());
      if (stream && this.blocks.length > 9) this.blocks.shift();
    }
    if (!audible && !this.voiced) {
      if (this.blocks.length > 2) this.blocks.shift();
      return null;
    }
    this.length += block.length;
    if (audible) {
      this.voiced++;
      this.quietSamples = 0;
      this.quietBlocks = 0;
    } else {
      this.quietSamples += block.length;
      this.quietBlocks++;
    }
    // 结尾的五秒等待不占指令时长，句中停顿仍计入。禁止在达到上限时发送半句。
    const long = this.length - this.quietSamples > 60 * WAVE_RATE;
    // 第三个有声块确认有效发声后再送入本地流，补回开头。尾部仅需少量静音，不发送整段等待。
    if (stream && !long && this.voiced >= 3) {
      if (audible && this.voiced === 3) {
        this.blocks.forEach(stream);
        this.blocks = [];
      } else if (audible || this.quietSamples <= WAVE_RATE * 0.6) stream(block);
    }
    if (!long && this.quietSamples * 1000 <= SILENCE_MS * WAVE_RATE) return null;
    const words = this.voiced;
    const blocks = this.blocks.slice(0, this.blocks.length - Math.max(0, this.quietBlocks - 2));
    this.blocks = [];
    this.length = this.voiced = this.quietSamples = this.quietBlocks = 0;
    if (long) {
      this.discarding = true;
      return "long";
    }
    if (words < 3) return null;
    if (stream) return "final";
    const result = new Float32Array(blocks.reduce((n, part) => n + part.length, 0));
    let offset = 0;
    for (const part of blocks) {
      result.set(part, offset);
      offset += part.length;
    }
    return result;
  }
}

function normalized(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s。！!.,，?？]+$/u, "");
}
export function voiceStop(text: string) {
  // 混说时转写可能在唤醒词后插入标点。只匹配完整口令，避免吞掉“输入 stop”等正文。
  const command = normalized(text).replace(
    /^(?:sky\s*(?:dive|fall)|请|please)(?:[，,。:：\s]+|(?=[停取结请]))/u,
    "",
  );
  return /^(?:stop\s*(?:监听|执行|操作)|停止\s*listening|停|停止|停一下|停止执行|紧急停止|停止操作|取消操作|取消|取消监听|停止监听|结束协作|stop|stop now|emergency stop|cancel|stop listening)$/u.test(
    command,
  );
}
export class GuidanceGate {
  private last = "";
  private at = 0;
  decide(text: string, armed: boolean, now: number) {
    if (voiceStop(text)) return "stop";
    if (!armed) return "preview";
    const key = normalized(text);
    if (!key || (key === this.last && now - this.at < 5000)) return "duplicate";
    this.last = key;
    this.at = now;
    return "send";
  }
}
export function frameChanged(previous: Uint8Array | null, next: Uint8Array) {
  if (!previous || next.length !== previous.length) return true;
  let changed = 0;
  for (let i = 0; i < next.length; i++) {
    if (Math.abs(next[i]! - previous[i]!) > 10 && ++changed >= Math.max(4, next.length * 0.0005))
      return true;
  }
  return false;
}

// 引导沿用原执行，回执可能没有新执行 id。Core 已原子校验 liveTarget，不能在急停时重读当前回合。
export function liveStopTarget(target: ZCodeLiveTarget, acceptedExecutionId: string | undefined) {
  return target.kind === "guide" ? target.foregroundExecutionId : acceptedExecutionId;
}

interface RoutingView {
  sessionId: string;
  logEpoch: string;
  inputRouting: { mode: string };
  control: {
    canStop: boolean;
    activeWorks: readonly { kind: string; foregroundExecutionId?: string }[];
  };
}
// 引导必须仍属于开始说话时的执行。切换、暂停队列、压缩和等待审批都不自动降级为新任务。
export function liveRoute(view: RoutingView | null, sessionId: string | null) {
  if (!sessionId || view?.sessionId !== sessionId) return null;
  const { mode } = view.inputRouting;
  if (mode === "startNow" && !view.control.canStop) return view.logEpoch + "/idle";
  if (!view.control.canStop || (mode !== "guide" && mode !== "enqueue")) return null;
  const id = view.control.activeWorks.find((w) => w.kind === "primaryTurn")?.foregroundExecutionId;
  return id ? view.logEpoch + "/guide/" + id : null;
}
