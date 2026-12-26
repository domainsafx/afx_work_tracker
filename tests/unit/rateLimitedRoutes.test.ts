
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    checkRateLimit: vi.fn(),
    getClientKey: vi.fn(),
    startDirectCall: vi.fn(),
    isParticipant: vi.fn(),
    sendMessage: vi.fn(),
    createTask: vi.fn(),
    findById: vi.fn(),
    createNotification: vi.fn(),
    createUser: vi.fn(),
    can: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
    auth: mocks.auth,
}));

vi.mock("@/lib/rateLimit", () => ({
    checkRateLimit: mocks.checkRateLimit,
    getClientKey: mocks.getClientKey,
}));

vi.mock("@/services/callService", () => ({
    callService: { startDirectCall: mocks.startDirectCall },
}));

vi.mock("@/services/chatService", () => ({
    chatService: {
        isParticipant: mocks.isParticipant,
        sendMessage: mocks.sendMessage,
    },
}));

vi.mock("@/services/taskService", () => ({
    taskService: { create: mocks.createTask },
}));

vi.mock("@/services/userService", () => ({
    userService: {
        findById: mocks.findById,
        create: mocks.createUser,
    },
}));

vi.mock("@/services/notificationService", () => ({
    notificationService: { create: mocks.createNotification },
}));

vi.mock("@/utils/permissions", () => ({
    can: mocks.can,
}));

import { POST as callsPOST } from "@/app/api/calls/route";
import { POST as chatPOST } from "@/app/api/chat/conversations/[id]/messages/route";
import { POST as tasksPOST } from "@/app/api/tasks/route";
import { POST as usersPOST } from "@/app/api/users/route";

const authenticatedSession = {
    user: {
        id: "test-user-1",
        name: "Test Admin",
        role: "SUPER_ADMIN",
    },
};

type RouteCase = {
    name: string;
    url: string;
    rateLimitArgs: [string, number, number];
    rateLimitMessage: string;
    invoke: (req: NextRequest) => Promise<Response>;
};

const routes: RouteCase[] = [
    {
        name: "Calls",
        url: "http://localhost/api/calls",
        rateLimitArgs: ["start-call:127.0.0.1:test-user-1", 10, 60_000],
        rateLimitMessage: "Too many call attempts, slow down.",
        invoke: (req) => callsPOST(req),
    },
    {
        name: "Chat messages",
        url: "http://localhost/api/chat/conversations/test-conversation/messages",
        rateLimitArgs: ["send-message:127.0.0.1:test-user-1", 30, 60_000],
        rateLimitMessage: "You're sending messages too fast, slow down.",
        invoke: (req) =>
            chatPOST(req, {
                params: Promise.resolve({ id: "test-conversation" }),
            }),
    },
    {
        name: "Tasks",
        url: "http://localhost/api/tasks",
        rateLimitArgs: ["create-task:127.0.0.1", 30, 60_000],
        rateLimitMessage: "Too many requests, slow down.",
        invoke: (req) => tasksPOST(req),
    },
    {
        name: "Users",
        url: "http://localhost/api/users",
        rateLimitArgs: ["create-user:127.0.0.1", 10, 60_000],
        rateLimitMessage: "Too many requests, slow down.",
        invoke: (req) => usersPOST(req),
    },
];

async function invokeRoute(route: RouteCase): Promise<Response> {
    const req = new NextRequest(route.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
    });

    return route.invoke(req);
}


describe("Shared rate limiting in mutating API routes", () => {
    beforeEach(() => {
        vi.clearAllMocks();

        mocks.auth.mockResolvedValue(authenticatedSession);
        mocks.getClientKey.mockReturnValue("127.0.0.1");
        mocks.checkRateLimit.mockResolvedValue({ allowed: true });

        // Chat must pass membership validation before parsing the body.
        mocks.isParticipant.mockResolvedValue(true);

        // Permission checks should pass so requests reach body validation.
        mocks.can.mockReturnValue(true);
    });

    describe.each(routes)("$name route", (route) => {
        it("returns 401 without calling the rate limiter when unauthenticated", async () => {
            mocks.auth.mockResolvedValue(null);

            const response = await invokeRoute(route);

            expect(response.status).toBe(401);
            expect(mocks.checkRateLimit).not.toHaveBeenCalled();
        });
        it("returns the original 429 response when the rate limit is exceeded", async () => {
            mocks.checkRateLimit.mockResolvedValue({
                allowed: false,
                reason: "LIMIT_EXCEEDED",
            });

            const response = await invokeRoute(route);

            expect(response.status).toBe(429);
            expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
            expect(mocks.checkRateLimit).toHaveBeenCalledWith(
                ...route.rateLimitArgs,
            );

            const body = await response.json();
            expect(body.error).toBe(route.rateLimitMessage);
        });

        it("returns 503 when the shared rate-limit store is unavailable", async () => {
            mocks.checkRateLimit.mockResolvedValue({
                allowed: false,
                reason: "STORE_UNAVAILABLE",
            });

            const response = await invokeRoute(route);

            expect(response.status).toBe(503);
            expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

            const body = await response.json();
            expect(body.error).toBe(
                "Rate-limit service temporarily unavailable. Please try again.",
            );
        });

        it("continues request processing when rate limiting allows the request", async () => {
            mocks.checkRateLimit.mockResolvedValue({ allowed: true });

            const response = await invokeRoute(route);

            // Empty body should fail schema validation after rate limiting.
            expect(response.status).toBe(400);
            expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
            expect(mocks.checkRateLimit).toHaveBeenCalledWith(
                ...route.rateLimitArgs,
            );
        });
    });
});
