import express from "express";
import {
    platformConfig, publicPlans, hotelsList, menu, tableState, placeOrder,
    updateGuestOrder, cancelGuestOrder, updateGuestProfile,
    raiseAlert, customerPay, raiseComplaint, myComplaints, myHistory, createPublicSupport,
    createDemoRequest, rateDishes, streamEvents,
} from "../controller/publicController.js";
import { rateLimit } from "../middleware/rateLimit.js";

const publicRouter = express.Router();
// Saari public limits sirf IP par. client_id client khud bhejta hai, usse key karte to har request naye id se bypass ho jati.
// Restaurant ke wifi par kai guest ek hi IP se aate hain, isliye limits thodi khuli rakhi hain
const perMin = (max) => rateLimit({ windowMs: 60_000, max });

publicRouter.get("/config", platformConfig);
publicRouter.get("/plans", publicPlans);
publicRouter.get("/hotels", perMin(60), hotelsList);
publicRouter.post("/support", rateLimit({ max: 15 }), createPublicSupport);
publicRouter.post("/demo-requests", rateLimit({ max: 10 }), createDemoRequest);

publicRouter.get("/:slug/menu", perMin(120), menu);
publicRouter.get("/:slug/events", perMin(30), streamEvents);
publicRouter.get("/:slug/table/:number", perMin(240), tableState);
publicRouter.post("/:slug/order", perMin(60), placeOrder);
publicRouter.put("/:slug/order/:id", perMin(60), updateGuestOrder);
publicRouter.post("/:slug/order/:id/cancel", perMin(40), cancelGuestOrder);
publicRouter.patch("/:slug/guest", perMin(40), updateGuestProfile);
publicRouter.post("/:slug/alert", perMin(30), raiseAlert);
publicRouter.post("/:slug/pay", perMin(20), customerPay);
publicRouter.post("/:slug/rate-dishes", perMin(25), rateDishes);
publicRouter.post("/:slug/complaint", perMin(15), raiseComplaint);
publicRouter.get("/:slug/complaints", perMin(60), myComplaints);
publicRouter.get("/:slug/history", perMin(60), myHistory);

export default publicRouter;
