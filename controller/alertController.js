import ResponseService from "../utils/httpService.js";
import { alertModel, tableModel } from "../model/index.js";
import { hotelIdOf, toId } from "../utils/hotelScope.js";
import { emitHotelUpdate } from "../services/events.js";

const resolve = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid alert id is required");
        const hotelId = hotelIdOf(req);
        const alert = await alertModel.findOne({ where: { pk_alert_id: id, fk_hotel_id: hotelId } });
        if (!alert) return ResponseService.notFound(res, "Alert not found");
        if (!alert.is_done) await alert.update({ is_done: true, done_at: new Date() });
        const table = await tableModel.findOne({ where: { pk_table_id: alert.fk_table_id } });
        emitHotelUpdate(hotelId, table?.table_number ?? null, "alert_resolved");
        return ResponseService.success(res, "Alert resolved");
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

export { resolve };
