const express = require('express');
const router = express.Router();
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

// POST: create payment intent
router.post('/create-payment-intent', async (req, res) => {
  const { price } = req.body;
  const amount = Math.round(price * 100); // Convert to cents

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency: 'bdt',
      payment_method_types: ['card'],
    });

    res.send({ clientSecret: paymentIntent.client_secret });
  } catch (error) {
    console.error(error.message);
    res.status(500).send({ error: error.message });
  }
});

router.post('/payments', async (req, res) => {
  const payment = new Payment(req.body);
  try {
    await payment.save();
    res.send({ message: 'Payment recorded successfully' });
  } catch (error) {
    res.status(500).send({ error: error.message });
  }
});


module.exports = router;
