import { hotelModel } from "./hotelModel.js";
import { roleModel } from "./roleModel.js";
import { staffModel } from "./staffModel.js";
import { categoryModel } from "./categoryModel.js";
import { dishModel } from "./dishModel.js";
import { dishPortionModel } from "./dishPortionModel.js";
import { tableModel, tableSessionModel, guestModel } from "./tableModel.js";
import { orderModel, orderItemModel } from "./orderModel.js";
import { billModel } from "./billModel.js";
import { alertModel } from "./alertModel.js";
import { paymentMethodModel } from "./paymentMethodModel.js";
import { pushSubscriptionModel } from "./pushModel.js";
import { orderStageModel } from "./orderStageModel.js";
import { planModel } from "./planModel.js";
import { subscriptionModel } from "./subscriptionModel.js";
import { complaintModel } from "./complaintModel.js";
import { supportTicketModel } from "./supportTicketModel.js";
import { dishRatingModel } from "./dishRatingModel.js";
import { platformConfigModel } from "./platformConfigModel.js";
import { demoRequestModel } from "./demoRequestModel.js";
import { couponModel } from "./couponModel.js";
import { refundModel } from "./refundModel.js";
import { passwordResetModel } from "./passwordResetModel.js";

// constraints: false -> purane data ke saath sync({ alter }) me FK error nahi aata, check controllers me hota hai
const fk = (name, extra = {}) => ({ foreignKey: name, constraints: false, ...extra });

staffModel.belongsTo(roleModel, fk("fk_role_id", { as: "role", targetKey: "id" }));
staffModel.belongsTo(hotelModel, fk("fk_hotel_id", { as: "hotel" }));

hotelModel.belongsTo(planModel, fk("fk_plan_id", { as: "plan" }));
hotelModel.hasMany(orderStageModel, fk("fk_hotel_id", { as: "stages" }));
orderStageModel.belongsTo(hotelModel, fk("fk_hotel_id", { as: "hotel" }));

subscriptionModel.belongsTo(hotelModel, fk("fk_hotel_id", { as: "hotel" }));
subscriptionModel.belongsTo(planModel, fk("fk_plan_id", { as: "plan" }));

complaintModel.belongsTo(hotelModel, fk("fk_hotel_id", { as: "hotel" }));
complaintModel.belongsTo(tableModel, fk("fk_table_id", { as: "table" }));
supportTicketModel.belongsTo(hotelModel, fk("fk_hotel_id", { as: "hotel" }));

categoryModel.hasMany(dishModel, fk("fk_category_id", { as: "dishes" }));
dishModel.belongsTo(categoryModel, fk("fk_category_id", { as: "category" }));
dishModel.hasMany(dishPortionModel, fk("fk_dish_id", { as: "portions" }));
dishPortionModel.belongsTo(dishModel, fk("fk_dish_id", { as: "dish" }));

tableModel.hasMany(tableSessionModel, fk("fk_table_id", { as: "sessions" }));
tableSessionModel.belongsTo(tableModel, fk("fk_table_id", { as: "table" }));
tableSessionModel.hasMany(guestModel, fk("fk_session_id", { as: "guests" }));
guestModel.belongsTo(tableSessionModel, fk("fk_session_id", { as: "session" }));

orderModel.belongsTo(tableModel, fk("fk_table_id", { as: "table" }));
orderModel.belongsTo(guestModel, fk("fk_guest_id", { as: "guest" }));
orderModel.hasMany(orderItemModel, fk("fk_order_id", { as: "items" }));
orderItemModel.belongsTo(orderModel, fk("fk_order_id", { as: "order" }));

billModel.belongsTo(tableModel, fk("fk_table_id", { as: "table" }));
billModel.hasMany(orderModel, fk("fk_bill_id", { as: "orders" }));
billModel.hasMany(refundModel, fk("fk_bill_id", { as: "refunds" }));
refundModel.belongsTo(billModel, fk("fk_bill_id", { as: "bill" }));
alertModel.belongsTo(tableModel, fk("fk_table_id", { as: "table" }));

dishModel.hasMany(dishRatingModel, fk("fk_dish_id", { as: "ratings" }));
dishRatingModel.belongsTo(dishModel, fk("fk_dish_id", { as: "dish" }));

export {
    hotelModel, roleModel, staffModel, categoryModel, dishModel, dishPortionModel,
    tableModel, tableSessionModel, guestModel, orderModel, orderItemModel,
    billModel, alertModel, paymentMethodModel, pushSubscriptionModel,
    orderStageModel, planModel, subscriptionModel, complaintModel, supportTicketModel,
    dishRatingModel, platformConfigModel, demoRequestModel,
    couponModel, refundModel, passwordResetModel,
};
