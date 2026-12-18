import express from "express";
import {
    platformConfig, publicPlans, hotelsList, menu, tableState, placeOrder,
    updateGuestOrder, cancelGuestOrder, updateGuestProfile,
    raiseAlert, customerPay, raiseComplaint, myComplaints, createPublicSupport,
    createDemoRequest, rateDishes, streamEvents,
} from "../controller/publicController.js";
import { rateLimit } from "../middleware/rateLimit.js";

const publicRouter = express.Router();
const guestKey = (req) => String(req.body?.guest?.id || req.body?.client_id || req.body?.guest_id || req.params?.slug || "");

publicRouter.get("/config", platformConfig);
publicRouter.get("/plans", publicPlans);
publicRouter.get("/hotels", hotelsList);
publicRouter.post("/support", rateLimit({ max: 15 }), createPublicSupport);
publicRouter.post("/demo-requests", rateLimit({ max: 10 }), createDemoRequest);

publicRouter.get("/:slug/menu", menu);
publicRouter.get("/:slug/events", streamEvents);
publicRouter.get("/:slug/table/:number", tableState);
publicRouter.post("/:slug/order", rateLimit({ max: 30, keyBy: guestKey }), placeOrder);
publicRouter.put("/:slug/order/:id", rateLimit({ max: 30, keyBy: guestKey }), updateGuestOrder);
publicRouter.post("/:slug/order/:id/cancel", rateLimit({ max: 20, keyBy: guestKey }), cancelGuestOrder);
publicRouter.patch("/:slug/guest", rateLimit({ max: 30, keyBy: guestKey }), updateGuestProfile);
publicRouter.post("/:slug/alert", rateLimit({ max: 20, keyBy: guestKey }), raiseAlert);
publicRouter.post("/:slug/pay", rateLimit({ max: 20, keyBy: guestKey }), customerPay);
publicRouter.post("/:slug/rate-dishes", rateLimit({ max: 25, keyBy: guestKey }), rateDishes);
publicRouter.post("/:slug/complaint", rateLimit({ max: 15, keyBy: guestKey }), raiseComplaint);
publicRouter.get("/:slug/complaints", myComplaints);

export default publicRouter;
