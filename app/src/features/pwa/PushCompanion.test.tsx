import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

vi.mock("./capabilities", () => ({
  getPwaCapabilities: () => ({
    standalone: true,
    ios: false,
    hasInstallPrompt: false,
    notifications: true,
    pushManager: true,
    serviceWorker: true,
  }),
}));

const { getPushPreferences, savePushPreferences } = vi.hoisted(() => ({
  getPushPreferences: vi.fn(),
  savePushPreferences: vi.fn(),
}));
vi.mock("./pushApi", () => ({
  getPushPreferences,
  savePushPreferences,
  deletePushSubscription: vi.fn(),
  sendPushTest: vi.fn(),
  subscribeForPush: vi.fn(),
}));

import { PUSH_DISMISSED_KEY, PushCompanion } from "./PushCompanion";

const off = { enabled: false, beforeTrip: true, duringTrip: true, afterTrip: true, futureMemories: false };

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn() });
  getPushPreferences.mockResolvedValue({ preferences: off });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("PushCompanion", () => {
  it("recuerda 'Ahora no' entre visitas y no vuelve a ofrecer el permiso", async () => {
    const { unmount } = render(<PushCompanion eligible />);
    fireEvent.click(screen.getByRole("button", { name: "Ahora no" }));
    expect(window.localStorage.getItem(PUSH_DISMISSED_KEY)).toBe("1");
    expect(screen.getByText("Está bien. No volveremos a insistir.")).toBeInTheDocument();
    unmount();

    render(<PushCompanion eligible />);
    expect(screen.queryByRole("button", { name: "Permitir acompañamiento" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ahora no" })).toBeNull();
    // Queda una vuelta discreta, sin insistir.
    fireEvent.click(screen.getByRole("button", { name: "Volver a ver el acompañamiento" }));
    expect(screen.getByRole("button", { name: "Permitir acompañamiento" })).toBeInTheDocument();
    expect(window.localStorage.getItem(PUSH_DISMISSED_KEY)).toBeNull();
  });

  it("no ofrece nada si no queda ningún viaje por vivir", () => {
    const { container } = render(<PushCompanion eligible={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("el ajuste de recuerdos futuros habla de avisos, no de guardar recuerdos", async () => {
    getPushPreferences.mockResolvedValue({ preferences: { ...off, enabled: true, futureMemories: true } });
    render(<PushCompanion eligible />);
    expect(await screen.findByRole("button", { name: "No avisar de recuerdos más adelante" })).toBeInTheDocument();
    expect(screen.queryByText(/guardar recuerdos/i)).toBeNull();
  });
});
