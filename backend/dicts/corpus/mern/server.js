import express from "express";
import mongoose from "mongoose";

const app = express();
app.use(express.json());

const Todo = mongoose.model("Todo", new mongoose.Schema({ title: String, done: Boolean }));

app.get("/api/todos", async (req, res) => {
  const items = await Todo.find().sort({ _id: -1 });
  res.json(items);
});

app.post("/api/todos", async (req, res) => {
  const created = await Todo.create({ title: req.body.title, done: false });
  res.status(201).json(created);
});

export default app;
