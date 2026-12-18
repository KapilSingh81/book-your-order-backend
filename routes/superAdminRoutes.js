import express from "express";
import {
    dashboard, ownerResetLink, listHotels, toggleHotelStatus, assignHotelPlan, updateHotelRating,
    listSubscriptions, approveSubscription,
    listPlans, savePlan, listComplaints, updateComplaint, listSupport, updateSupport,
    getPlatformSettings, updatePlatformSettings, listDemoRequests, updateDemoRequest,
} from "../controller/superAdminController.js";
import Auth, { onlySuperAdmin } from "../middleware/auth.js";

const superAdminRouter = express.Router();
superAdminRouter.use(Auth, onlySuperAdmin);

superAdminRouter.get("/dashboard", dashboard);
superAdminRouter.get("/hotels", listHotels);
superAdminRouter.patch("/hotels/:id/status", toggleHotelStatus);
superAdminRouter.patch("/hotels/:id/rating", updateHotelRating);
superAdminRouter.post("/hotels/:id/assign-plan", assignHotelPlan);
superAdminRouter.post("/hotels/:id/reset-link", ownerResetLink);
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
superAdminRouter.get("/demo-requests", listDemoRequests);
superAdminRouter.patch("/demo-requests/:id", updateDemoRequest);

export default superAdminRouter;
