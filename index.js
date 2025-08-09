require('dotenv').config()
//const jwt = require('jsonwebtoken');
const express=require('express')
const cors=require('cors')
const app=express()
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const admin = require("firebase-admin");
const { messaging } = require('firebase-admin');
const port=process.env.PORT || 3000

const stripe = require('stripe')(process.env.PAYMENT_GATEWAY_KEY);

// middleware
app.use(cors())
app.use(express.json())

const serviceAccount = require("./firebase-adminsdk-key.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
})

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.lcrd7ak.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});



async function run() {
  try {
    // Connect the client to the server	(optional starting in v4.7)
    //await client.connect();

    const db = client.db("SportsClub")
    console.log('CONNECTED TO MongoDB!')

    // DB Collections
    const courtsList=db.collection("courts")
    const AllBookings=db.collection("bookings")
    const usersCollection=db.collection("users")
    const paymentsCollection=db.collection("payments")
    const announcementsCollection=db.collection("announcements")

    const verifyFBToken = async (req, res, next) => {
      const authHeader = req.headers.authorization;
      if (!authHeader){
        return res.status(401).send({ message: 'Unauthorized Access' })
      }
      const token = authHeader.split(' ')[1];
      if (!token){
        return res.status(401).send({ message: 'Unauthorized Access' })
      }

      //verify the token
      try{
        const decoded = await admin.auth().verifyIdToken(token)
        req.decoded=decoded;
        next();
      }
      catch(error){
        return res.status(403).send({ message: 'Forbidden Access' })
      }

    }

    // GET data for courts page- all courts
    app.get("/courts", async (req, res) => {
        try{
            const allCourts = await courtsList.find().toArray()
            res.send(allCourts)
        } catch (error) {
            res.status(500).send({message: "Failed to fetch courts list", error})
        }
    })

    // POST court Bookings data to db
    app.post('/bookings', async(req, res) =>{
      try{
        const booking= req.body
        const result=await AllBookings.insertOne(booking)
        res.send(result)
      } catch (error) {
        res.status(500).send({message: "Failed to create booking", error})
      }
    })
    app.get('/bookings', verifyFBToken, async(req, res) =>{
      try {
        const email = req.query.email
        const query = email ? {userEmail: email} : {}
        const result=await AllBookings.find(query).toArray()
        res.send(result)
      } catch (error) {
        res.status(500).send({message: "Failed to fetch bookings", error})
      }
    })

    // get pending bookings
    app.get("/bookings/pending", async(req, res) =>{
      try{
        const pendingBookings=await AllBookings.find({status: "pending"}).toArray();

        res.send(pendingBookings);
      } catch (error) {
        console.error("Failed to load pending bookings", error);
        res.status(500).send({message: "Failed to load pending bookings"});
      }
    })

    // PATCH approve booking and make user a member
    app.patch("/bookings/approve/:id", async (req, res) => {
      const bookingId = req.params.id;
      const { userEmail } = req.body;

      const result = await AllBookings.updateOne(
        { _id: new ObjectId(bookingId) },
        { $set: { status: 'approved' } }
      );

      const userUpdate = await usersCollection.updateOne(
        { email: userEmail },
        { $set: { role: 'member' } }
      );

      res.send({ modifiedCount: result.modifiedCount });
    });


    // get a specific booking by id for payment
    app.get('/bookings/:id', verifyFBToken, async(req, res) => {
      try{
        const id =req.params.id;

        const booking=await AllBookings.findOne({_id:new ObjectId(id) });

        if (!booking){
          return res.status(404).send({message: 'Parcel not found'});
        }

        res.send(booking);
      }
      catch (error) {
        console.error('Error fetching booking:', error);
        res.status(500).send({message: 'Failed to fetch booking data'})
      }
    })

    // stripe payment api
    app.post('/create-payment-intent', async(req, res) => {
      const amountInPoisa = req.body.amountInPoisa
      try{
        const paymentIntent = await stripe.paymentIntents.create({
          amount: amountInPoisa,
          currency: 'bdt',
          payment_method_types: ['card'],
        })

        res.json({clientSecret: paymentIntent.client_secret})
      } catch (error){
        res.status(500).json({error: error.message})
      }
    })

    //
    app.get('/payments', verifyFBToken, async(req, res) =>{
      try {
        const userEmail=req.query.email;

        const query=userEmail ? {email: userEmail} : {};
        const options = {sort: {paid_at: -1}};

        const payments = await paymentsCollection.find(query, options).toArray();
        res.send(payments)
      } catch(error) {
        console.error('Error fetching payment history', error);
        res.status(500).send({message: 'Failed to get payments'});
      }
    })


    // record payment and update booking status
    app.post('/payments', async (req, res) => {
      try {
        const {id, email, amount, paymentMethod, transactionId} = req.body;

        //update booking payment status
        const updateResult = await AllBookings.updateOne(
          {_id: new ObjectId(id)},
          {$set: {payment_status: 'paid'}}
        )

        if (updateResult.modifiedCount === 0) {
          return res.status(400).send({message: 'Booking not found or already paid'})
        }

        // insert payment record
        const paymentDoc = {
          id, email, amount, paymentMethod, transactionId, 
          paid_at_string: new Date().toISOString(),
          paid_at: new Date(),
        };

        const paymentResult = await paymentsCollection.insertOne(paymentDoc);

        res.status(201).send({
          message: 'Payment recorded and booking marked as paid',
          insertedId: paymentResult.insertedId,
        })
      } catch (error) {
        console.log('Payment processing failed:', error);
        res.status(500).send({message: 'Failed to record Payment'});
      }
    })

    // Bookings endpoints for dashboard
    app.patch('/bookings/:id', async(req, res) =>{
      try{
        const id = req.params.id
        const update=req.body
        const filter={_id: new ObjectId(id)}
        const result=await AllBookings.updateOne(filter, {$set: update})
        res.send(result)
      } catch (error) {
        res.status(500).send({message: "Failed to update booking", error})
      }
    })
    // Cancel booking user dashboard
    app.delete('/bookings/:id', async (req, res) => {
    try {
      const id = req.params.id;

      const result = await AllBookings.deleteOne({_id: new ObjectId(id)});
      res.send(result);

    } catch (error) {
      console.error("Delete error:", error);
      res.status(500).send({ message: 'Failed to delete booking', error });
    }
  });

  // GET members only (role: 'member')
app.get('/members', async (req, res) => {
  try {
    const nameQuery = req.query.name;
    const filter = {
      status: 'approved',
      ...(nameQuery ? { name: { $regex: nameQuery, $options: 'i' } } : {})
    };

    const members = await AllBookings.find(filter).toArray();
    res.send(members);
  } catch (err) {
    console.error('Error fetching members:', err);
    res.status(500).send({ message: 'Failed to fetch members' });
  }
});

app.delete('/members/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const result = await AllBookings.deleteOne({ _id: new ObjectId(id) });
    res.send(result);
  } catch (err) {
    console.error('Failed to delete member', err);
    res.status(500).send({ message: 'Failed to delete member' });
  }
});

// Get all unique users from AllBookings with optional search
app.get('/all-users', async (req, res) => {
  try {
    const search = req.query.search || '';

    const pipeline = [
      {
        $group: {
          _id: "$userEmail",
          name: { $first: "$userName" },
          email: { $first: "$userEmail" },
          registeredAt: { $first: "$date" }
        }
      },
      {
        $match: {
          $or: [
            { name: { $regex: search, $options: 'i' } },
            { email: { $regex: search, $options: 'i' } }
          ]
        }
      }
    ];

    const users = await AllBookings.aggregate(pipeline).toArray();
    res.send(users);
  } catch (err) {
    console.error("Failed to get all users:", err);
    res.status(500).send({ message: "Failed to get users" });
  }
});

// POST create
app.post('/announcements', async (req, res) => {
  try {
    const announcement = req.body;
    const result = await announcementsCollection.insertOne(announcement);
    res.send(result);
  } catch (err) {
    res.status(500).send({ message: 'Failed to create announcement', err });
  }
});

// GET all
app.get('/announcements', async (req, res) => {
  try {
    const result = await announcementsCollection.find().sort({ date: -1 }).toArray();
    res.send(result);
  } catch (err) {
    res.status(500).send({ message: 'Failed to fetch announcements', err });
  }
});

// DELETE
app.delete('/announcements/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const result = await announcementsCollection.deleteOne({ _id: new ObjectId(id) });
    res.send(result);
  } catch (err) {
    res.status(500).send({ message: 'Failed to delete announcement', err });
  }
});

// UPDATE
app.patch('/announcements/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const updates = req.body;
    const result = await announcementsCollection.updateOne(
      { _id: new ObjectId(id) },
      { $set: updates }
    );
    res.send(result);
  } catch (err) {
    res.status(500).send({ message: 'Failed to update announcement', err });
  }
});

// Get all courts
app.get('/admin/courts', async (req, res) => {
  const result = await courtsList.find().toArray();
  res.send(result);
});

// Add court
app.post('/admin/courts', async (req, res) => {
  const result = await courtsList.insertOne(req.body);
  res.send(result);
});

// Update court
app.patch('/admin/courts/:id', async (req, res) => {
  const result = await courtsList.updateOne(
    { _id: new ObjectId(req.params.id) },
    { $set: req.body }
  );
  res.send(result);
});

// Delete court
app.delete('/admin/courts/:id', async (req, res) => {
  const result = await courtsList.deleteOne({ _id: new ObjectId(req.params.id) });
  res.send(result);
});

app.get('/admin/bookings/confirmed', async (req, res) => {
  const result = await AllBookings.find({ status: 'confirmed' }).toArray();
  res.send(result);
});









    // Send a ping to confirm a successful connection
    //await client.db("admin").command({ ping: 1 });
    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);


app.get('/', (req, res) =>{
    res.send('Sports Club Opening')
})

app.listen(port, () =>{
    console.log(`Sports Club is running on port ${port}`)
})