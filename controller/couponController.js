import ResponseService from "../utils/httpService.js";
import { couponModel, hotelModel } from "../model/index.js";
import { hotelIdOf, isBlank, money, toBool, toId } from "../utils/hotelScope.js";
import { couponCode } from "../services/discount.js";
import { parseDayKey } from "../utils/businessDay.js";

const dto = (c) => ({
    id: c.pk_coupon_id, code: c.code, type: c.type, value: Number(c.value), minAmount: Number(c.min_amount),
    maxDiscount: c.max_discount === null ? null : Number(c.max_discount), startsOn: c.starts_on, endsOn: c.ends_on,
    usageLimit: c.usage_limit, usedCount: c.used_count, active: c.is_active,
});

/** body se coupon ke fields. Galat ho to { error } */
const read = (b) => {
    const code = couponCode(b.code);
    if (!/^[A-Z0-9_-]{3,20}$/.test(code)) return { error: "Coupon code must be 3 to 20 letters or numbers, without spaces" };
    if (!["percent", "flat"].includes(b.type)) return { error: "Choose percent or amount" };
    const value = Number(b.value);
    if (!(value > 0)) return { error: "Enter a discount above zero" };
    if (b.type === "percent" && value > 100) return { error: "A discount cannot be more than 100%" };
    const min = isBlank(b.minAmount) ? 0 : Number(b.minAmount);
    if (!(min >= 0)) return { error: "Minimum bill must be zero or more" };
    const max = isBlank(b.maxDiscount) ? null : Number(b.maxDiscount);
    if (max !== null && !(max > 0)) return { error: "Maximum discount must be above zero" };
    const limit = isBlank(b.usageLimit) ? null : Number(b.usageLimit);
    if (limit !== null && !toId(limit)) return { error: "Usage limit must be a whole number above zero" };
    const starts = isBlank(b.startsOn) ? null : parseDayKey(b.startsOn);
    const ends = isBlank(b.endsOn) ? null : parseDayKey(b.endsOn);
    if ((!isBlank(b.startsOn) && !starts) || (!isBlank(b.endsOn) && !ends)) return { error: "Enter valid dates" };
    if (starts && ends && starts > ends) return { error: "The end date must be after the start date" };
    if (value >= 1e7 || min >= 1e7 || (max ?? 0) >= 1e7) return { error: "That amount is too large" };
    return { data: { code, type: b.type, value: money(value), min_amount: money(min), max_discount: max === null ? null : money(max), usage_limit: limit, starts_on: starts, ends_on: ends } };
};

const list = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const [rows, hotel] = await Promise.all([
            couponModel.findAll({ where: { fk_hotel_id: hotelId }, order: [["pk_coupon_id", "DESC"]] }),
            hotelModel.findOne({ where: { pk_hotel_id: hotelId }, attributes: ["counter_discount_max"] }),
        ]);
        return ResponseService.success(res, "Coupons retrieved", { coupons: rows.map(dto), counterDiscountMax: Number(hotel.counter_discount_max) });
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const save = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const { data, error } = read(req.body);
        if (error) return ResponseService.badRequest(res, error);
        const taken = await couponModel.findOne({ where: { fk_hotel_id: hotelId, code: data.code } });
        if (taken) return ResponseService.conflict(res, `Coupon ${data.code} already exists`);
        const row = await couponModel.create({ ...data, fk_hotel_id: hotelId });
        return ResponseService.created(res, "Coupon created", dto(row));
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const own = (req) => couponModel.findOne({ where: { pk_coupon_id: toId(req.params.id) ?? 0, fk_hotel_id: hotelIdOf(req) } });

const setActive = async (req, res) => {
    try {
        const row = await own(req);
        if (!row) return ResponseService.notFound(res, "Coupon not found");
        await row.update({ is_active: toBool(req.body.active, true) });
        return ResponseService.success(res, "Coupon updated", dto(row));
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

/** Purane bills par code ka naam likha rehta hai, isliye coupon hatane se unka record nahi bigadta */
const remove = async (req, res) => {
    try {
        const row = await own(req);
        if (!row) return ResponseService.notFound(res, "Coupon not found");
        await row.destroy();
        return ResponseService.success(res, "Coupon deleted");
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const setCounterLimit = async (req, res) => {
    try {
        const max = Number(req.body.percent);
        if (isBlank(req.body.percent) || !(max >= 0 && max <= 100)) return ResponseService.badRequest(res, "The limit must be between 0 and 100%");
        await hotelModel.update({ counter_discount_max: max }, { where: { pk_hotel_id: hotelIdOf(req) } });
        return ResponseService.success(res, "Counter discount limit saved", { counterDiscountMax: max });
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export { list, save, setActive, remove, setCounterLimit };
