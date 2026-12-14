import express from "express";
import {
    hotelsList, menu, tableState, placeOrder,
    updateGuestOrder, cancelGuestOrder, updateGuestProfile,
    raiseAlert, customerPay, raiseComplaint, myComplaints, createPublicSupport,
    rateDishes, streamEvents,
} from "../controller/publicController.js";
import { rateLimit } from "../middleware/rateLimit.js";

const publicRouter = express.Router();

publicRouter.get("/hotels", hotelsList);
publicRouter.post("/support", rateLimit({ max: 15 }), createPublicSupport);

publicRouter.get("/:slug/menu", menu);
publicRouter.get("/:slug/events", streamEvents);
publicRouter.get("/:slug/table/:number", tableState);
publicRouter.post("/:slug/order", rateLimit({ max: 30 }), placeOrder);
publicRouter.put("/:slug/order/:id", rateLimit({ max: 30 }), updateGuestOrder);
publicRouter.post("/:slug/order/:id/cancel", rateLimit({ max: 20 }), cancelGuestOrder);
publicRouter.patch("/:slug/guest", rateLimit({ max: 30 }), updateGuestProfile);
publicRouter.post("/:slug/alert", rateLimit({ max: 20 }), raiseAlert);
publicRouter.post("/:slug/pay", rateLimit({ max: 20 }), customerPay);
publicRouter.post("/:slug/rate-dishes", rateLimit({ max: 25 }), rateDishes);
publicRouter.post("/:slug/complaint", rateLimit({ max: 15 }), raiseComplaint);
publicRouter.get("/:slug/complaints", myComplaints);

export default publicRouter;
