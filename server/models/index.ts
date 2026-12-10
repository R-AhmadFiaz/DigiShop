// Registers every Mongoose model. The server imports this at startup, before connecting, so
// collections and indexes exist before the first request — as when Express loaded every controller.
import "./accountingActivationEvent.model.ts";
import "./businessBrand.model.ts";
import "./businessEntity.model.ts";
import "./businessSetup.model.ts";
import "./businessTransaction.model.ts";
import "./capitalEvent.model.ts";
import "./category.model.ts";
import "./customer.model.ts";
import "./customerLedger.model.ts";
import "./expense.model.ts";
import "./financialAccount.model.ts";
import "./goodsReceipt.model.ts";
import "./invoiceAdjustment.model.ts";
import "./invoiceCustomerNameCorrection.model.ts";
import "./order.model.ts";
import "./product.model.ts";
import "./purchaseOrder.model.ts";
import "./shop.model.ts";
import "./stockLog.model.ts";
import "./supplierCutover.model.ts";
import "./supplierSettlement.model.ts";
import "./user.model.ts";
