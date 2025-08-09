const mongoose = require('mongoose');

const paymentSchema = new mongoose.Schema({
  email: String,
  courtType: String,
  slots: [String],
  date: String,
  price: Number,
  transactionId: String,
  bookingId: String,
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('Payment', paymentSchema);
