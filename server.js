import { IS_PROD, NODE_ENV, bool, corsOrigins, validateEnv } from "./config/env.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { dbConnect, syncSchemaOnBoot } from "./config/db.config.js";
import { UPLOAD_DIR } from "./config/uploads.js";
import "./model/index.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { newRequestId } from "./utils/httpService.js";
import { seedRoles } from "./seed/roles.js";
import authRouter from "./routes/authRoutes.js";
import hotelRouter from "./routes/hotelRoutes.js";
import roleRouter from "./routes/roleRoutes.js";
import staffRouter from "./routes/staffRoutes.js";
import categoryRouter from "./routes/categoryRoutes.js";
import dishRouter from "./routes/dishRoutes.js";
import dishPortionRouter from "./routes/dishPortionRoutes.js";
import tableRouter from "./routes/tableRoutes.js";
import paymentMethodRouter from "./routes/paymentMethodRoutes.js";
import orderRouter from "./routes/orderRoutes.js";
import billRouter from "./routes/billRoutes.js";
import couponRouter from "./routes/couponRoutes.js";
import alertRouter from "./routes/alertRoutes.js";
import publicRouter from "./routes/publicRoutes.js";
import pushRouter from "./routes/pushRoutes.js";
import superAdminRouter from "./routes/superAdminRoutes.js";
import complaintRouter from "./routes/complaintRoutes.js";
import supportRouter from "./routes/supportRoutes.js";
import { initPush, checkStaleOrders } from "./services/push.js";
import { closeAllStreams } from "./services/events.js";
import { warnIfMailOff } from "./services/mailer.js";
import { razorpayWebhook } from "./controller/paymentController.js";

// ---------- process-level safety nets ----------
process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (err) => {
    console.error("Uncaught exception, exiting:", err);
    // State may be corrupt: let the platform restart us
    setTimeout(() => process.exit(1), 100).unref();
});

validateEnv();

const app = express();
// Render / Cloudflare sit in front: number of proxy hops to trust (for req.ip and rate limits)
const trustProxy = process.env.TRUST_PROXY ?? "1";
app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy)
    : /^(true|false)$/i.test(trustProxy) ? bool(trustProxy) : trustProxy);
app.disable("x-powered-by");

// Request id: shown to the user on 5xx and printed in the server log
app.use((req, res, next) => {
    req.id = newRequestId();
    res.setHeader("X-Request-Id", req.id);
    next();
});

// ---------- API docs (dev only, or ENABLE_API_DOCS=true). Mounted before helmet's strict CSP ----------
if (!IS_PROD || bool(process.env.ENABLE_API_DOCS)) {
    const [{ default: swaggerUi }, { swaggerSpec }] = await Promise.all([
        import("swagger-ui-express"),
        import("./config/swagger.config.js"),
    ]);
    app.use("/api-docs", helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(swaggerSpec));
}

// ---------- security headers ----------
app.use(helmet({
    // The Cloudflare frontend (other origin) loads /uploads images
    crossOriginResourcePolicy: { policy: "cross-origin" },
    // JSON API: nothing to render
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
}));

// ---------- CORS ----------
const origins = corsOrigins();
const allowed = origins.length ? origins : (IS_PROD ? [] : ["http://localhost:4200"]);
app.use(cors({ origin: allowed }));

// Razorpay webhook ko raw body chahiye (signature check), isliye express.json se pehle
app.post("/api/payments/razorpay/webhook", express.raw({ type: "application/json", limit: "256kb" }), razorpayWebhook);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
// Express 5 me body na ho to req.body undefined hota hai
app.use((req, res, next) => { req.body ??= {}; next(); });

// Uploaded images: never sniffed / executed as HTML or script
app.use("/uploads", express.static(UPLOAD_DIR, {
    index: false,
    dotfiles: "deny",
    maxAge: "7d",
    setHeaders: (res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
    },
}));

app.get("/", (req, res) => res.send("Welcome to the Book Your Order API"));

// Render health check: process up AND database reachable
app.get("/healthz", async (req, res) => {
    try {
        await dbConnect.query("SELECT 1");
        res.status(200).json({ ok: true });
    } catch (e) {
        console.error("healthz: database check failed:", e.message);
        res.status(503).json({ ok: false });
    }
});

app.use("/api/auth", authRouter);
app.use("/api/hotel", hotelRouter);
app.use("/api/role", roleRouter);
app.use("/api/staff", staffRouter);
app.use("/api/category", categoryRouter);
app.use("/api/dish", dishRouter);
app.use("/api/dish-portion", dishPortionRouter);
app.use("/api/table", tableRouter);
app.use("/api/payment-method", paymentMethodRouter);
app.use("/api/order", orderRouter);
app.use("/api/bill", billRouter);
app.use("/api/coupon", couponRouter);
app.use("/api/alert", alertRouter);
app.use("/api/push", pushRouter);
app.use("/api/public", publicRouter);
app.use("/api/super-admin", superAdminRouter);
app.use("/api/complaint", complaintRouter);
app.use("/api/support", supportRouter);

app.use(notFoundHandler);
app.use(errorHandler);

// ---------- background jobs: never crash the process, never overlap ----------
const timers = [];
const every = (name, ms, job) => {
    let running = false;
    const t = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            await job();
        } catch (e) {
            console.error(`job ${name} failed:`, e?.message || e);
        } finally {
            running = false;
        }
    }, ms);
    timers.push(t);
};

const PORT = Number(process.env.PORT) || 8000;
let server = null;
let shuttingDown = false;

const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received: shutting down`);
    const force = setTimeout(() => {
        console.error("Shutdown took longer than 10s, forcing exit");
        process.exit(1);
    }, 10_000);
    force.unref();

    for (const t of timers) clearInterval(t);
    const closed = closeAllStreams();
    if (closed) console.log(`closed ${closed} live update stream(s)`);

    const finish = async () => {
        try {
            await dbConnect.close();
        } catch (e) {
            console.error("error closing database:", e.message);
        }
        process.exit(0);
    };
    if (server) {
        server.close(() => finish());
        // Idle keep-alive sockets would keep server.close() waiting
        server.closeIdleConnections?.();
    } else {
        finish();
    }
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

try {
    await dbConnect.authenticate();
    console.log(`Database connected: ${await syncSchemaOnBoot()}`);
    await seedRoles();
    initPush();
    warnIfMailOff();
    every("stale-orders", 30_000, checkStaleOrders);
    server = app.listen(PORT, () => console.log(`Server listening on port ${PORT} (NODE_ENV=${NODE_ENV})`));
} catch (err) {
    console.error("Startup failed (database):", err.message);
    process.exit(1);
}
