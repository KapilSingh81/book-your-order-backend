import express from "express";
import {
    getMine, updateMine, getBySlug,
    listStages, createStage, updateStage, reorderStages, deleteStage,
    dashboard, getPlans, requestPlanUpgrade,
} from "../controller/hotelController.js";
import { dayReport } from "../controller/reportController.js";
import { planCheckout, planVerify } from "../controller/paymentController.js";
import { upload } from "../middleware/upload.js";
import Auth, { allow } from "../middleware/auth.js";

const hotelRouter = express.Router();

hotelRouter.get("/slug/:slug", getBySlug);
hotelRouter.get("/me", Auth, getMine);
hotelRouter.put(
    "/me",
    Auth,
    allow("owner"),
    upload.fields([{ name: "logo", maxCount: 1 }, { name: "cover_image", maxCount: 1 }]),
    updateMine,
);

// Dynamic order workflow stages
hotelRouter.get("/stages", Auth, listStages);
hotelRouter.post("/stages", Auth, allow("owner"), createStage);
hotelRouter.put("/stages/reorder", Auth, allow("owner"), reorderStages);
hotelRouter.put("/stages/:id", Auth, allow("owner"), updateStage);
hotelRouter.delete("/stages/:id", Auth, allow("owner"), deleteStage);

// Owner analytics & subscription plan
hotelRouter.get("/dashboard", Auth, allow("owner"), dashboard);
hotelRouter.get("/reports/day", Auth, allow("owner"), dayReport);
hotelRouter.get("/plans", Auth, allow("owner"), getPlans);
hotelRouter.post("/plans/upgrade", Auth, allow("owner"), requestPlanUpgrade);
// Razorpay: plan ka online payment (amount server pe plan se, activation signature + Razorpay confirm ke baad)
hotelRouter.post("/plans/checkout", Auth, allow("owner"), planCheckout);
hotelRouter.post("/plans/verify", Auth, allow("owner"), planVerify);

export default hotelRouter;
