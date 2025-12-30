require("dotenv").config();
const { Product } = require('../models')
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const createCsvWriter = require('csv-writer').createObjectCsvWriter;
const cloudinary = require("../utils/cloudinary")
const { uploadToS3 } = require("../middleware/aws.Middleware"); // your S3 helper
require('dotenv').config();


const createProduct = async (data, file) => {
  const { article, category } = data;

  if (!article || !Array.isArray(category) || category.length !== 1) {
    throw new Error("Article and exactly one category are required.");
  }

  const [cat] = category;
  let { categoryCode, color, size, type, quality } = cat;

  if (!categoryCode || !color) {
    throw new Error("Category must have categoryCode and color");
  }

  // Keep size as a string
  size = size || "";

  // Convert type and quality to arrays if not already
  type = Array.isArray(type) ? type : [type || ""];
  quality = Array.isArray(quality) ? quality : [quality || ""];

  cat.size = size;
  cat.type = type;
  cat.quality = quality;

  // Image upload handling( insated of this AWS S3 will be used)
  if (file) {
    const backendUrl = "https://apex-api.testsdlc.in";
    const relativePath = `/uploads/${file.filename}`;
    cat.image = [`${backendUrl}${relativePath}`]; // store as array
  }

  console.log("Uploaded image URL:", cat.image);

  // Generate unique SQU code including article
  const typeCode = type.includes("Soft") && type.includes("Hard") ? "SH" :
    type.includes("Soft") ? "S" :
      type.includes("Hard") ? "H" : "X";
  const colorCode = color ? color.toUpperCase().replace(/\s+/g, '') : "X";
  const categoryCodeChar = categoryCode ? categoryCode.substring(0, 5).toUpperCase() : "XXXXX";
  const qualityCode = quality.includes("A") && quality.includes("B") ? "AB" :
    quality.includes("A") ? "A" :
      quality.includes("B") ? "B" : "X";

  const randomNum = Math.floor(1000 + Math.random() * 9000); // 4-digit random number
  const SQU = `#${randomNum}${article}${categoryCodeChar}${colorCode}${size}${typeCode}${qualityCode}`;
  cat.SQU = SQU;

  // Check if article exists
  let product = await Product.findOne({ article });

  if (product) {
    const exists = product.category.some(c =>
      c.color === color &&
      c.size === size &&
      c.isActive === true &&
      JSON.stringify(c.type) === JSON.stringify(type) &&
      JSON.stringify(c.quality) === JSON.stringify(quality)
    );

    if (exists) {
      throw new Error("Category with same details already exists for this article.");
    }

    product.category.push(cat);
    await product.save();
    return product;
  } else {
    const newProduct = await Product.create({ article, category: [cat] });
    return newProduct;
  }
};

// second type for adding product with multiple color and size in single request
const createProductTypeTwo = async (data) => {
  const { article, categoryCode, sizes, colors, types, qualities, articleCode, files } = data;

  const selectedTypes = Array.isArray(types) && types.length ? types : ["Soft", "Hard"];
  const selectedQualities = Array.isArray(qualities) && qualities.length ? qualities : ["A", "B"];
  const uploadedFiles = Array.isArray(files) ? files : [];

  const newCategories = [];

  for (let i = 0; i < sizes.length; i++) {
    const size = sizes[i];

    // 🟢 Normalize color (capitalize first letter, lowercase rest)
    let color = colors[i] || "";
    color = color.charAt(0).toUpperCase() + color.slice(1);

    // ✅ Upload image to AWS S3
    let uploadedImageUrl = [];
    if (uploadedFiles[i]) {
      try {
        const fileUrl = await uploadToS3(uploadedFiles[i]);
        uploadedImageUrl = [fileUrl];
      } catch (err) {
        console.error("AWS S3 upload failed:", err);
        throw new Error("Failed to upload image to AWS S3");
      }
    }

    const cat = {
      categoryCode,
      size,
      color,
      type: selectedTypes,
      quality: selectedQualities,
      articleCode: articleCode || undefined,
      image: uploadedImageUrl,
      isActive: true,
    };

    // 🔢 Generate SQU
    const typeCode =
      selectedTypes.includes("Soft") && selectedTypes.includes("Hard")
        ? "SH"
        : selectedTypes.includes("Soft")
        ? "S"
        : selectedTypes.includes("Hard")
        ? "H"
        : "X";

    const colorCode = color ? color.toUpperCase().replace(/\s+/g, "") : "X";
    const categoryCodeChar = categoryCode
      ? categoryCode.substring(0, 5).toUpperCase()
      : "XXXXX";

    const qualityCode =
      selectedQualities.includes("A") && selectedQualities.includes("B")
        ? "AB"
        : selectedQualities.includes("A")
        ? "A"
        : selectedQualities.includes("B")
        ? "B"
        : "X";

    const randomNum = Math.floor(1000 + Math.random() * 9000);
    const SQU = `#${randomNum}${article}${categoryCodeChar}${colorCode}${size}${typeCode}${qualityCode}`;
    cat.SQU = SQU;

    newCategories.push(cat);
  }

  // 🔍 Check if product exists
  let product = await Product.findOne({ article });

  if (product) {
    const existingKeys = new Set(
      product.category.map(
        (cat) =>
          `${cat.categoryCode}-${cat.size}-${cat.color.toLowerCase()}-${cat.type.join(",")}-${cat.quality.join(",")}`
      )
    );

    const duplicates = [];
    const filteredCategories = [];

    for (const cat of newCategories) {
      const key = `${cat.categoryCode}-${cat.size}-${cat.color.toLowerCase()}-${cat.type.join(",")}-${cat.quality.join(",")}`;
      if (existingKeys.has(key)) {
        duplicates.push({ size: cat.size, color: cat.color });
      } else {
        filteredCategories.push(cat);
      }
    }

    if (duplicates.length > 0) {
      const duplicateList = duplicates
        .map((d) => `Size: ${d.size}, Color: ${d.color}`)
        .join("; ");
      throw new Error(
        `Article ${article} already has the following size-color combinations: ${duplicateList}`
      );
    }

    if (filteredCategories.length > 0) {
      product.category.push(...filteredCategories);
    } else {
      throw new Error(`No new categories to add for article "${article}".`);
    }
  } else {
    product = new Product({
      article,
      category: newCategories,
      isActive: true,
    });
  }

  await product.save();
  return product;
};

const getProducts = async (page = 1, limit = 10, search = "") => {
  const skip = (page - 1) * limit;

  const pipeline = [];

  // Step 1: Unwind categories
  pipeline.push({ $unwind: "$category" });

  // Step 2: Only keep active categories
  pipeline.push({ $match: { "category.isActive": true } });

  // Step 3: Apply search if provided
  if (search && search.trim() !== "") {
    const regex = new RegExp(search.trim(), "i");
    pipeline.push({
      $match: {
        $or: [
          { article: { $regex: regex } },
          { "category.categoryCode": { $regex: regex } },
          { "category.color": { $regex: regex } },
          { "category.size": { $regex: regex } },
          { "category.type": { $regex: regex } },
          { "category.quality": { $regex: regex } },
          { articlecode: { $regex: regex } },
        ]
      }
    });
  }

  // Step 4: Group back to product level with only active categories
  pipeline.push({
    $group: {
      _id: "$_id",
      article: { $first: "$article" },
      category: { $push: "$category" },
      articleCode: { $first: "$articleCode" },
      updatedAt: { $first: "$updatedAt" }
    }
  });

  // Step 5: Sort, skip & limit
  pipeline.push({ $sort: { updatedAt: -1 } });
  pipeline.push({ $skip: skip });
  pipeline.push({ $limit: limit });

  // Fetch products
  const products = await Product.aggregate(pipeline);

  // Count total items (without skip & limit)
  const countPipeline = pipeline.slice(0, -3).concat([
    { $count: "totalItems" }
  ]);
  const countResult = await Product.aggregate(countPipeline);
  const totalItems = countResult[0]?.totalItems || 0;
  const totalPages = Math.ceil(totalItems / limit);

  return {
    products,
    pagination: {
      currentPage: page,
      totalPages,
      totalItems
    }
  };
};

//get by id also get article code 
const getProductById2 = async (id) => {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) {
    throw new Error("Invalid category ID format");
  }

  // Find only the product containing that category and return just that matched category
  const product = await Product.findOne(
    { "category._id": id },
    { "category.$": 1, article: 1 } // Return only the matched category and article
  );

  if (!product || !product.category?.length) {
    throw new Error("Category not found");
  }

  // Map image array to full AWS S3 URLs
  const category = product.category[0];
  const updatedCategory = {
    ...category.toObject(),
    image: category.image.map(
      (filenameOrUrl) => `https://apex-product.s3.ap-south-1.amazonaws.com/apex-all-images/${filenameOrUrl}`
    ),
  };
  
  return {
    article: product.article,
    category: product.category[0]
  };
};

  const getProductById = async (id) => {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) {
    throw new Error("Invalid product ID format");
  }

  return await Product.findById(id);
};

const updateProductByCategoryId = async (categoryId, updateData, file) => {
  // Find the product containing the category with this _id
  const product = await Product.findOne({ "category._id": categoryId });
  if (!product) throw new Error("Category with given ID not found");
  if (!product.isActive) throw new Error("Product is deleted");

  // Find the category index
  const catIndex = product.category.findIndex(c => c._id.equals(categoryId));
  if (catIndex === -1) throw new Error("Category with given ID not found");

  const category = product.category[catIndex];

  // ✅ Update allowed fields
  if (updateData.color) category.color = updateData.color;
  if (updateData.size) category.size = updateData.size;
  if (updateData.articleCode) category.articleCode = updateData.articleCode;

  // ✅ Handle file upload exactly like createProduct
  if (file) {
  try {
    const fileUrl = await uploadToS3(file); // ⬅️ Upload to AWS
    category.image = [fileUrl]; // store as array, same as your old logic
  } catch (err) {
    console.error("AWS S3 upload failed:", err);
    throw new Error("Failed to upload image to AWS S3");
  }
} 
else if (updateData.image) {
  category.image = updateData.image; // keep/update existing URL
}

  // Save changes
  product.category[catIndex] = category;
  const updatedProduct = await product.save();

  return updatedProduct;
};

const deleteProduct = async (categoryId) => {
  // Find the product containing the category
  const product = await Product.findOne({ "category._id": categoryId });
  if (!product) {
    throw new Error("Category with given ID not found");
  }

  // Find the category index
  const catIndex = product.category.findIndex(c => c._id.equals(categoryId));
  if (catIndex === -1) {
    throw new Error("Category with given ID not found");
  }

  // Soft-delete only the category, not the whole product
  product.category[catIndex].isActive = false;

  // Save the product
  await product.save();

  return {
    message: "Article deleted successfully",
    product,
  };
};

// const parseCSV = (filePath) => {
//   return new Promise((resolve, reject) => {
//     const articlesMap = {};

//     fs.createReadStream(filePath)
//       .on("error", reject)
//       .pipe(csv())
//       .on("data", (row) => {
//         try {
//           if (!row.article || !row.categoryCode) return;

//           const articleNumber = row.article.trim();
//           const category = {
//             categoryCode: row.categoryCode.trim(),
//             color: row.color?.trim() || "",
//             size: row.size?.trim() || "", // size is single value
//             type: row.type ? row.type.split(",").map(t => t.trim()) : [], // multiselect
//             quality: row.quality ? row.quality.split(",").map(q => q.trim()) : [], // multiselect
//           };

//           if (!articlesMap[articleNumber]) {
//             articlesMap[articleNumber] = {
//               article: articleNumber,
//               category: [],
//             };
//           }

//           articlesMap[articleNumber].category.push(category);
//         } catch (err) {
//           reject(err);
//         }
//       })
//       .on("end", () => {
//         resolve(Object.values(articlesMap));
//       });
//   });

// };

const parseCSV = (filePath) => {
  return new Promise((resolve, reject) => {
    const articlesMap = {};

    fs.createReadStream(filePath)
      .on("error", reject)
      .pipe(csv())
      .on("data", (row) => {
        try {
          if (!row.article || !row.categoryCode) return;

          const articleNumber = row.article.trim();

          // Helper function to normalize color casing
          const normalizeColor = (color) => {
          if (!color) return "";
          return color.charAt(0).toUpperCase() + color.slice(1);
         };

          // Split color by comma and normalize each
          const colors = row.color
            ? row.color
                .split(",")
                .map((c) => normalizeColor(c.trim()))
                .filter(Boolean)
            : [""];

          // Parse other multi-select fields
          const types = row.type
            ? row.type.split(",").map((t) => t.trim()).filter(Boolean)
            : [];
          const qualities = row.quality
            ? row.quality.split(",").map((q) => q.trim()).filter(Boolean)
            : [];

          const size = row.size?.trim() || "";

          // Initialize article entry if not exists
          if (!articlesMap[articleNumber]) {
            articlesMap[articleNumber] = {
              article: articleNumber,
              category: [],
            };
          }

          // Create a category entry for each color
          colors.forEach((color) => {
            const category = {
              categoryCode: row.categoryCode.trim(),
              color,
              size,
              type: types,
              quality: qualities,
            };

            articlesMap[articleNumber].category.push(category);
          });
        } catch (err) {
          reject(err);
        }
      })
      .on("end", () => {
        resolve(Object.values(articlesMap));
      });
  });
};

const uploadToDB = async (parsedData) => {
  if (!Array.isArray(parsedData) || parsedData.length === 0) {
    throw new Error("Uploaded CSV is empty or invalid.");
  }

  for (const item of parsedData) {
    const article = item.article.trim();
    const categories = item.category;

    if (!article || !categories || !Array.isArray(categories)) {
      console.warn("⚠️ Skipping invalid item:", item);
      continue;
    }

    let product = await Product.findOne({ article });

    if (!product) {
      // Create new product with SQU for each category
      for (const cat of categories) {
        const { categoryCode, color, size } = cat;

        const typeCode = cat.type.includes("Soft") && cat.type.includes("Hard") ? "SH" :
          cat.type.includes("Soft") ? "S" :
            cat.type.includes("Hard") ? "H" : "X";

        const qualityCode = cat.quality.includes("A") && cat.quality.includes("B") ? "AB" :
          cat.quality.includes("A") ? "A" :
            cat.quality.includes("B") ? "B" : "X";

        const colorCode = color ? color.toUpperCase().replace(/\s+/g, '') : "X";
        const categoryCodeChar = categoryCode ? categoryCode.substring(0, 5).toUpperCase() : "XXXXX";
        const randomNum = Math.floor(1000 + Math.random() * 9000);

        cat.SQU = `#${randomNum}${article}${categoryCodeChar}${colorCode}${size}${typeCode}${qualityCode}`;
      }

      product = await Product.create({ article, category: categories });
      console.log(`🆕 Created new product: ${article}`);
      continue;
    }

    // Update existing product
    for (const newCat of categories) {
      const { categoryCode, color, size } = newCat;

      // Check duplicate **based only on size, color, article, categoryCode**
      const duplicate = product.category.some(c =>
        c.categoryCode === categoryCode &&
        c.color === color &&
        c.size === size
      );

      if (duplicate) {
        console.warn(`⚠️ Duplicate category found for article ${article} with category ${categoryCode}, color ${color}, size ${size}. Skipping.`);
        continue;
      }

      // Generate SQU
      const typeCode = newCat.type.includes("Soft") && newCat.type.includes("Hard") ? "SH" :
        newCat.type.includes("Soft") ? "S" :
          newCat.type.includes("Hard") ? "H" : "X";

      const qualityCode = newCat.quality.includes("A") && newCat.quality.includes("B") ? "AB" :
        newCat.quality.includes("A") ? "A" :
          newCat.quality.includes("B") ? "B" : "X";

      const colorCode = newCat.color ? newCat.color.toUpperCase().replace(/\s+/g, '') : "X";
      const categoryCodeChar = newCat.categoryCode ? newCat.categoryCode.substring(0, 5).toUpperCase() : "XXXXX";
      const randomNum = Math.floor(1000 + Math.random() * 9000);

      newCat.SQU = `#${randomNum}${article}${categoryCodeChar}${colorCode}${newCat.size}${typeCode}${qualityCode}`;

      product.category.push(newCat);
    }

    await product.save();
    console.log(`🔄 Updated existing product: ${article}`);
  }

  console.log("✅ Upload completed successfully!");
};

//4. Main process function
const processCSV = async (file) => {
  if (!file || !file.path) {
    throw new Error('No file uploaded');
  }

  const uploadedFilePath = file.path;
  console.log('Processing file:', uploadedFilePath);

  try {
    // 1. Parse newly uploaded file
    const newParsedData = await parseCSV(uploadedFilePath);
    if (!Array.isArray(newParsedData) || newParsedData.length === 0) {
      throw new Error('Uploaded CSV is empty or invalid');
    }
    // 3. Merge both new and old by article
    const articleMap = new Map();
    for (const item of newParsedData) {
      articleMap.set(item.article, item);
    }

    const mergedData = Array.from(articleMap.values());

    // 4. Validate and upload to DB FIRST
    await uploadToDB(mergedData);

  } catch (err) {
    console.error('Error while processing CSV:', err.message);
    throw err;
  } finally {
    // 6. Clean up: remove uploaded temp file
    if (fs.existsSync(uploadedFilePath)) {
      fs.unlink(uploadedFilePath, (err) => {
        if (err) console.error('Failed to delete temp file:', err.message);
        else console.log('Temp uploaded file deleted');
      });
    }
  }
};

// Add Article Code only if article and categoryCode both match
const processCSVforarticlcode = (filePath) => {
  return new Promise((resolve, reject) => {
    const results = [];
    fs.createReadStream(filePath)
      .pipe(csv())
      .on('data', (data) => results.push(data))
      .on('end', () => resolve(results))
      .on('error', (err) => reject(err));
  });
};

// Upload to DB
const uploadToDBForArticleCode = async (parsedData) => {
  const normalizedData = parsedData.map((item) => ({
    article: item.article?.toString().trim(),
    categoryCode: item.categoryCode?.toString().trim(),
    articleCode: item.articleCode?.toString().trim(),
  }));

  const duplicateEntries = [];

  // Step 1: Validate all entries before updating
  for (const { article, categoryCode, articleCode } of normalizedData) {
    if (!article || !categoryCode || !articleCode) {
      throw new Error(`Missing fields in row: ${JSON.stringify({ article, categoryCode, articleCode })}`);
    }

    const product = await Product.findOne({ article });
    if (!product) {
      throw new Error(`Article '${article}' not found in DB`);
    }

    const categoryExists = product.category.some(
      (cat) => String(cat.categoryCode) === String(categoryCode)
    );

    if (!categoryExists) {
      throw new Error(`CategoryCode '${categoryCode}' not found in article '${article}'`);
    }

    // If the articleCode is already same, count as duplicate
    if (String(product.articleCode) === String(articleCode)) {
      duplicateEntries.push(`${article} [${categoryCode}]`);
    }
  }

  // Step 2: If duplicates found, block the entire upload
  if (duplicateEntries.length > 0) {
    throw new Error(
      `Upload blocked: Article code all ready exist for Folling Article[category Code] ${duplicateEntries.join(', ')} `
    );
  }

  //Apply updates
  // for (const { article, articleCode } of normalizedData) {
  //   const product = await Product.findOne({ article });
  //   product.articleCode = Number(articleCode);
  //   await product.save();
  //   console.log(`Updated articleCode for article ${article}`);
  // }

  // console.log("All article codes uploaded successfully.");
};

// Main function to handle CSV upload
const processCSVForArticleCode = async (file) => {
  if (!file || !file.path) {
    throw new Error('No file uploaded');
  }

  const uploadedFilePath = file.path;
  console.log('Processing file:', uploadedFilePath);

  try {
    const parsedData = await processCSVforarticlcode(uploadedFilePath);
    if (!Array.isArray(parsedData) || parsedData.length === 0) {
      throw new Error('Uploaded CSV is empty or invalid');
    }

    await uploadToDBForArticleCode(parsedData);
  } catch (err) {
    console.error('Error while processing CSV:', err.message);
    throw err;
  } finally {
    if (fs.existsSync(uploadedFilePath)) {
      fs.unlink(uploadedFilePath, (err) => {
        if (err) console.error('Failed to delete temp file:', err.message);
        else console.log('Temp uploaded file deleted');
      });
    }
  }
};

// const addArticleCodetoProduct = async ({ article, category }) => {
//   const product = await Product.findOne({ article });

//   if (!product) {
//     throw new Error(`Article '${article}' not found`);
//   }

//   category.forEach((catInput) => {
//     const { categoryCode, color, size, type, quality, articleCode } = catInput;

//     if (!categoryCode || !color || !size || !type || !quality || !articleCode) {
//       throw new Error(
//         "Each category must have categoryCode, color, size, type, quality, and articleCode"
//       );
//     }

//     // Find the exact category in the product that matches all fields
//     const existingCategory = product.category.find((cat) => {
//       const typeMatch =
//         Array.isArray(cat.type) &&
//         Array.isArray(type) &&
//         cat.type.length === type.length &&
//         cat.type.every((t) => type.includes(t));

//       const qualityMatch =
//         Array.isArray(cat.quality) &&
//         Array.isArray(quality) &&
//         cat.quality.length === quality.length &&
//         cat.quality.every((q) => quality.includes(q));

//       return (
//         cat.categoryCode === categoryCode &&
//         cat.color.toLowerCase() === color.toLowerCase() &&
//         cat.size === size &&
//         typeMatch &&
//         qualityMatch
//       );
//     });

//     if (existingCategory) {
//       // Update only the articleCode
//       existingCategory.articleCode = articleCode;
//     } else {
//       throw new Error(
//         `No existing category found matching categoryCode=${categoryCode}, color=${color}, size=${size}, type=${JSON.stringify(
//           type
//         )}, quality=${JSON.stringify(quality)}`
//       );
//     }
//   });

//   await product.save();
//   return product;
// };

const addArticleCodetoProduct = async ({ article, articleCode }) => {
  const product = await Product.findOne({ article });

  if (!product) {
    throw new Error(`Article '${article}' not found`);
  }

  if (product.articleCode) {
    throw new Error(`Article '${article}' already has an articleCode: '${product.articleCode}'`);
  }

  // Set articleCode at product level
  product.articleCode = articleCode;

  await product.save();

  return product;
};

const updatearticlecode= async (id, updateData) => {
  // Find the product containing the category with this _id
  const product = await Product.findById(id);
  if (!product.isActive) throw new Error("Product is deleted");

  // ✅ Update allowed fields
  if (updateData.articleCode) 
     product.articleCode = updateData.articleCode;

  const updatedProduct = await product.save();

  return updatedProduct;
};

const deleteArticleCode = async (id) => {
  const product = await Product.findByIdAndUpdate(
    id,
    { $unset: { articleCode: 1 } }, // removes the key completely
    { new: true }
  );

  if (!product) throw new Error("Product not found");
  return product;
};

module.exports = {
  createProduct,
  createProductTypeTwo,
  getProductById2,
  getProducts,
  getProductById,
  updateProductByCategoryId,
  deleteProduct,
  processCSV,
  processCSVForArticleCode,
  addArticleCodetoProduct,
  updatearticlecode,
  deleteArticleCode
}