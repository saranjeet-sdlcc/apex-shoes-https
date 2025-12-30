const express = require('express');
const router = express.Router();
const { productController } = require('../controllers');
const { requireAuth, requireAdminRoles } = require('../middleware/auth.authorization')
const upload = require('../middleware/csv.multer'); 
const imageuploads = require("../middleware/imageUpload.Middleware");

// Route to add new article or add category to existing article
router.post('/category',imageuploads.single("image"),requireAuth, requireAdminRoles('Admin', 'Administrator' ,'Sales Person','Production Manager'), productController.createProduct);
router.post('/addArticle',imageuploads.array("image"),requireAuth, requireAdminRoles('Admin', 'Administrator' ,'Sales Person','Production Manager'), productController.createProductTypeTwoController);
router.get('/',requireAuth, requireAdminRoles('Admin', 'Administrator','Sales Person','Production Manager'), productController.getProducts);
router.get('/getone/:id',requireAuth, requireAdminRoles('Admin', 'Administrator','Sales Person','Production Manager'), productController.getProductByIds2);
router.get('/:id',requireAuth, requireAdminRoles('Admin', 'Administrator','Sales Person','Production Manager'), productController.getProductByIds);
router.put('/:id/update',imageuploads.single("image"),requireAuth, requireAdminRoles('Admin', 'Administrator','Sales Person','Production Manager'), productController.updateProduct);
router.delete('/:id/',requireAuth, requireAdminRoles('Admin', 'Administrator','Sales Person','Production Manager'), productController.deleteProduct);
router.delete('/deletecode/:id', requireAuth, requireAdminRoles('Administrator', 'Production Manager','Admin', 'Warehouse Manager'), productController.deleteArticleCodesss);

// upload csv 
router.post('/upload-csv', upload.single('file'), productController.uploadCSVController);
//Routes to add Article code 
router.post('/addcode', productController.addArticleCodeToProduct);
router.put('/:id/articlecode', productController.updatearticlecode);
//csv file upload for article code 
router.post('/addcode/csv',upload.single('file'), productController.uploadarticlecodeCSVController);

module.exports = router;
