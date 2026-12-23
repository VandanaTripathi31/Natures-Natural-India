import { Router } from "express";
import {
  createBlog,
  createBlogCategory,
  deleteBlog,
  getBlogById,
  getBlogCategories,
  getBlogs,
  toggleBlogStatus,
  updateBlog,
  uploadContentImage,
} from "../controllers/blogController.js";
import { protectAdmin } from "../middleware/authMiddleware.js";
import { handleBlogUpload } from "../middleware/uploadMiddleware.js";
import {
  validateBlogCategory,
  validateBlogId,
  validateBlogStatus,
  validateCreateBlog,
  validateUpdateBlog,
} from "../middleware/validateBlog.js";

const router = Router();

// Every blog admin route requires a signed-in admin. The public blog API
// lives separately under /api/public/blogs.
router.use(protectAdmin);

router.get("/categories", getBlogCategories);
router.post("/categories", validateBlogCategory, createBlogCategory);
router.post("/images", handleBlogUpload, uploadContentImage);

router.get("/", getBlogs);
router.get("/:id", validateBlogId, getBlogById);
router.post("/", handleBlogUpload, validateCreateBlog, createBlog);
router.put("/:id", validateBlogId, handleBlogUpload, validateUpdateBlog, updateBlog);
router.patch("/:id/status", validateBlogId, validateBlogStatus, toggleBlogStatus);
router.delete("/:id", validateBlogId, deleteBlog);

export default router;
