// Whether the Paseo daemon runs on the computer this client runs on. Open hands
// a file to the daemon host's default app only there; from another computer it
// would open on a screen nobody is looking at.

// A round trip slower than this is a remote host (Paseo's relay). On the same
// computer or a LAN it takes a few ms.
export const SLOW_LINK_MS = 40;

export type HostLink = { canOpen: boolean; rttMs: number; device?: string };

type CheckHost = (input: { workspaceId: string; workspaceDirectory: string }) => Promise<{ canOpen: boolean; device?: string }>;

// Whether the host can open files, its computer name, and the faster of two
// round trips, so one slow start doesn't count.
export function hostLinkQuery(workspaceId: string, workspaceDirectory: string, checkHost: CheckHost) {
  return {
    queryKey: ["progress", "host-link", workspaceId],
    queryFn: async (): Promise<HostLink> => {
      let rttMs = Infinity;
      let answer: { canOpen: boolean; device?: string } = { canOpen: false };
      for (let round = 0; round < 2; round++) {
        const started = Date.now();
        answer = await checkHost({ workspaceId, workspaceDirectory });
        rttMs = Math.min(rttMs, Date.now() - started);
      }
      return { canOpen: answer.canOpen, rttMs, ...(answer.device ? { device: answer.device } : {}) };
    },
    staleTime: Infinity,
  };
}

// The Paseo desktop app hands its page the computer's name (paseoDesktop.deviceName);
// a browser and the phone apps have none.
export function clientDevice(scope: unknown = globalThis): string | null {
  const desktop = (scope as { paseoDesktop?: { deviceName?: unknown } } | null)?.paseoDesktop;
  return typeof desktop?.deviceName === "string" && desktop.deviceName ? desktop.deviceName : null;
}

// The same computer only when the link is fast and, where both names are known,
// they match: another name is another computer however fast the link, and two
// computers with one name still differ by the relay's round trip. A browser has
// no name, so a browser on another computer over a fast LAN counts as here.
export function sameMachine(link: HostLink | null | undefined, client: string | null): boolean {
  if (!link) return false;
  if (client && link.device && client !== link.device) return false;
  return link.rttMs <= SLOW_LINK_MS;
}

// Whether Open downloads the file instead of opening it on the host: only in the
// desktop and web apps on another computer. The phone apps open it on the host.
export function downloads(link: HostLink | null | undefined, client: string | null, platform: string): boolean {
  return platform === "web" && !sameMachine(link, client);
}

// Whether Open does anything from this client: it downloads the file, or opens
// it on the host when the host can open files.
export function openWorks(link: HostLink | null | undefined, client: string | null, platform: string): boolean {
  if (!link) return false;
  return downloads(link, client, platform) || link.canOpen;
}
