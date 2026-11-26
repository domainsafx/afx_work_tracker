export interface ParsedUserAgent {
  browser: string;
  os: string;
  device: "desktop" | "mobile" | "tablet" | "unknown";
}

export function parseUserAgent(uaString?: string | null): ParsedUserAgent {
  if (!uaString || typeof uaString !== "string") {
    return {
      browser: "Unknown",
      os: "Unknown",
      device: "unknown",
    };
  }

  const ua = uaString.trim();
  if (!ua) {
    return {
      browser: "Unknown",
      os: "Unknown",
      device: "unknown",
    };
  }

  // Device Detection
  let device: "desktop" | "mobile" | "tablet" | "unknown" = "desktop";
  if (/(ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk)/i.test(ua)) {
    device = "tablet";
  } else if (/(mobi|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini|webos)/i.test(ua)) {
    device = "mobile";
  }

  // OS Detection
  let os = "Unknown";
  if (/windows nt 10\.0/i.test(ua)) {
    os = "Windows 10/11";
  } else if (/windows nt 6\.3/i.test(ua)) {
    os = "Windows 8.1";
  } else if (/windows nt 6\.2/i.test(ua)) {
    os = "Windows 8";
  } else if (/windows nt 6\.1/i.test(ua)) {
    os = "Windows 7";
  } else if (/windows/i.test(ua)) {
    os = "Windows";
  } else if (/iphone|ipad|ipod/i.test(ua)) {
    const match = ua.match(/os (\d+([._]\d+)*) like mac os x/i);
    os = match ? `iOS ${match[1].replace(/_/g, ".")}` : "iOS";
  } else if (/macintosh|mac os x/i.test(ua)) {
    const match = ua.match(/mac os x (\d+([._]\d+)*)/i);
    os = match ? `macOS ${match[1].replace(/_/g, ".")}` : "macOS";
  } else if (/android/i.test(ua)) {
    const match = ua.match(/android\s+([0-9.]+)/i);
    os = match ? `Android ${match[1]}` : "Android";
  } else if (/cros/i.test(ua)) {
    os = "Chrome OS";
  } else if (/linux/i.test(ua)) {
    os = "Linux";
  }

  // Browser Detection
  let browser = "Unknown";
  if (/edg\/([0-9.]+)/i.test(ua)) {
    const match = ua.match(/edg\/([0-9.]+)/i);
    browser = match ? `Edge ${match[1].split(".")[0]}` : "Edge";
  } else if (/opr\/([0-9.]+)|opera/i.test(ua)) {
    const match = ua.match(/opr\/([0-9.]+)/i);
    browser = match ? `Opera ${match[1].split(".")[0]}` : "Opera";
  } else if (/samsungbrowser\/([0-9.]+)/i.test(ua)) {
    const match = ua.match(/samsungbrowser\/([0-9.]+)/i);
    browser = match ? `Samsung Internet ${match[1].split(".")[0]}` : "Samsung Internet";
  } else if (/chrome\/([0-9.]+)/i.test(ua)) {
    const match = ua.match(/chrome\/([0-9.]+)/i);
    browser = match ? `Chrome ${match[1].split(".")[0]}` : "Chrome";
  } else if (/version\/([0-9.]+).*safari/i.test(ua)) {
    const match = ua.match(/version\/([0-9.]+)/i);
    browser = match ? `Safari ${match[1].split(".")[0]}` : "Safari";
  } else if (/firefox\/([0-9.]+)/i.test(ua)) {
    const match = ua.match(/firefox\/([0-9.]+)/i);
    browser = match ? `Firefox ${match[1].split(".")[0]}` : "Firefox";
  }

  return { browser, os, device };
}
