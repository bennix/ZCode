import { voiceStop } from "./liveGuidance.js";

export interface SkyDivePreview {
  steps: string[];
  sensitive: boolean;
  answer?: string;
  invalid?: "math" | "stop";
}

const sensitiveAction =
  /删除|移除|清空|清除|销毁|卸载|覆盖|替换|格式化|发送|发给|发邮件|发消息|发到|转发|分享|共享|发布|公开|提交|上传|授权|密码|付款|支付|购买|下单|转账|汇款|转帐|转款|\b(?:delete|remove|erase|clear|wipe|uninstall|overwrite|replace|format|rm|send|email|forward|share|publish|post|submit|upload|grant|password|pay|buy|purchase|transfer)\b/iu;

// 只识别完整的二元算式。既不解释脚本，也不把未识别的算式当作电脑操作。
function arithmetic(input: string) {
  const text = input
    .replace(/^(?:计算|算一下|calculate\b|what is\b)\s*/iu, "")
    .replace(/[=？?。]$/u, "")
    .trim();
  if (!/^[\d.\s+*/×÷=()-]+$/u.test(text) || !/\d/u.test(text)) return;
  const pair = /^([+-]?\d+(?:\.\d+)?)\s*([+*/×÷-])\s*([+-]?\d+(?:\.\d+)?)$/u.exec(text);
  if (!pair) return null;
  const a = Number(pair[1]),
    b = Number(pair[3]);
  if ([a, b].some((n) => Math.abs(n) > Number.MAX_SAFE_INTEGER)) return null;
  const op = pair[2];
  const result = op === "+" ? a + b : op === "-" ? a - b : op === "*" || op === "×" ? a * b : a / b;
  if (!Number.isFinite(result) || Math.abs(result) > Number.MAX_SAFE_INTEGER) return null;
  return String(Number.isInteger(result) ? result : Number(result.toPrecision(14)));
}

export function previewSkyDive(input: string, locale: string, now = new Date()): SkyDivePreview {
  const text = input.trim();
  const local = { steps: [], sensitive: false };
  if (voiceStop(text)) return { ...local, invalid: "stop" };
  const key = text.replace(/[?？。!！]+$/u, "").trim();
  if (/^(?:现在几点了?|现在时间|当前时间|几点了?|time|what time is it)$/iu.test(key))
    return {
      ...local,
      answer: now.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
    };
  if (
    /^(?:今天几号|今天是?几月几[日号]|今天星期几|日期|今天的日期|date|today['’]s date|what is today['’]s date)$/iu.test(
      key,
    )
  )
    return { ...local, answer: now.toLocaleDateString(locale, { dateStyle: "full" }) };
  const result = arithmetic(text);
  if (result === null) return { ...local, invalid: "math" };
  if (result !== undefined) return { ...local, answer: result };
  const steps = text
    .split(/(?:[;；\n]+|[，,。]?\s*(?:然后|接着|随后|\b(?:and\s+)?then\b))/iu)
    .map((step) => step.trim())
    .filter(Boolean);
  return {
    steps: steps.length ? steps : [text],
    sensitive: sensitiveAction.test(text.normalize("NFKC")),
  };
}
