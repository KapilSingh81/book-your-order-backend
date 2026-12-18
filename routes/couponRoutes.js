import express from "express";
import { list, save, setActive, remove, setCounterLimit } from "../controller/couponController.js";
import Auth, { allow } from "../middleware/auth.js";

const couponRouter = express.Router();
couponRouter.use(Auth);

/**
 * @swagger
 * tags:
 *   name: Coupons
 *   description: Owner ke coupon aur counter ki chhoot ki seema
 */
couponRouter.get("/list", allow("counter"), list);
couponRouter.post("/create", allow("owner"), save);
couponRouter.put("/counter-limit", allow("owner"), setCounterLimit);
couponRouter.patch("/:id", allow("owner"), setActive);
couponRouter.delete("/:id", allow("owner"), remove);

export default couponRouter;
