import express from "express";
import {
    dashboard, listHotels, toggleHotelStatus, assignHotelPlan, updateHotelRating,
    listSubscriptions, approveSubscription,
    listPlans, savePlan, listComplaints, updateComplaint, listSupport, updateSupport,
    getPlatformSettings, updatePlatformSettings,
} from "../controller/superAdminController.js";
import Auth, { onlySuperAdmin } from "../middleware/auth.js";

const superAdminRouter = express.Router();
superAdminRouter.use(Auth, onlySuperAdmin);

superAdminRouter.get("/dashboard", dashboard);
superAdminRouter.get("/hotels", listHotels);
superAdminRouter.patch("/hotels/:id/status", toggleHotelStatus);
superAdminRouter.patch("/hotels/:id/rating", updateHotelRating);
superAdminRouter.post("/hotels/:id/assign-plan", assignHotelPlan);
superAdminRouter.get("/platform-config", getPlatformSettings);
superAdminRouter.put("/platform-config", updatePlatformSettings);
superAdminRouter.get("/subscriptions", listSubscriptions);
superAdminRouter.post("/subscriptions/:id/approve", approveSubscription);
superAdminRouter.get("/plans", listPlans);
superAdminRouter.post("/plans", savePlan);
superAdminRouter.put("/plans/:id", savePlan);
superAdminRouter.get("/complaints", listComplaints);
superAdminRouter.patch("/complaints/:id", updateComplaint);
superAdminRouter.get("/support", listSupport);
superAdminRouter.patch("/support/:id", updateSupport);

export default superAdminRouter;
